<?php
/**
 * AI traffic: records, on the server, the requests of AI crawlers (GPTBot,
 * ChatGPT-User, ClaudeBot, PerplexityBot…) and the visits that come from an AI
 * assistant (ChatGPT, Perplexity, Gemini…), queues them, and sends them to
 * Mentazia in batches from WP-Cron, so no visitor ever waits for it. Off by
 * default; needs the brand's collection key. No cookie is set, no visitor
 * identifier is kept, and nothing is recorded for ordinary visitors.
 *
 * The queue is a small table with one row per event: concurrent requests each
 * add their own row, and a send removes only the rows it sent.
 *
 * @package Mentazia_GEO
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Mentazia_GEO_AI_Traffic {

	/** The option that held the queue before 1.2.0; moved into the table on install. */
	const QUEUE      = 'mentazia_geo_ai_queue';
	const TABLE      = 'mentazia_geo_ai_events';
	const DB_OPTION  = 'mentazia_geo_ai_db';
	const DB_VERSION = '1';
	const LAST       = 'mentazia_geo_ai_last';
	const CRON       = 'mentazia_geo_ai_send';
	const SCHEDULE   = 'mentazia_geo_five_minutes';
	const MAX_QUEUE  = 2000;
	const BATCH      = 500;
	/** Events kept per client address and minute: a real crawler stays well under it, a flood does not evict the rest. */
	const PER_CLIENT_PER_MINUTE = 60;
	const PATH                  = '/api/collect/v1/events';

	/**
	 * Cloudflare's published ranges (cloudflare.com/ips). CF-Connecting-IP is believed only from them; the
	 * `mentazia_geo_cloudflare_ranges` filter updates the list.
	 */
	const CLOUDFLARE = array(
		'173.245.48.0/20',
		'103.21.244.0/22',
		'103.22.200.0/22',
		'103.31.4.0/22',
		'141.101.64.0/18',
		'108.162.192.0/18',
		'190.93.240.0/20',
		'188.114.96.0/20',
		'197.234.240.0/22',
		'198.41.128.0/17',
		'162.158.0.0/15',
		'104.16.0.0/13',
		'104.24.0.0/14',
		'172.64.0.0/13',
		'131.0.72.0/22',
		'2400:cb00::/32',
		'2606:4700::/32',
		'2803:f800::/32',
		'2405:b500::/32',
		'2405:8100::/32',
		'2a06:98c0::/29',
		'2c0f:f248::/32',
	);

	/** User-agent tokens of the AI crawlers and agents, as the Mentazia catalog lists them (kept in step by a test). */
	const CRAWLERS = array(
		'ai2bot',
		'amazonbot',
		'amzn-searchbot',
		'amzn-user',
		'applebot',
		'baiduspider',
		'bingbot',
		'bytespider',
		'ccbot',
		'chatgpt-user',
		'claude-agent',
		'claude-searchbot',
		'claude-user',
		'claudebot',
		'cohere-ai',
		'cohere-training-data-crawler',
		'diffbot',
		'duckassistbot',
		'facebookbot',
		'google-agent',
		'google-cloudvertexbot',
		'google-gemininotebook',
		'google-notebooklm',
		'googlebot',
		'gptbot',
		'meta-externalagent',
		'meta-externalfetcher',
		'meta-webindexer',
		'mistralai-index',
		'mistralai-training',
		'mistralai-user',
		'novaact',
		'oai-searchbot',
		'omgili/',
		'omgilibot',
		'perplexity-user',
		'perplexitybot',
		'petalbot',
		'timpibot',
		'yandexbot',
		'youbot',
	);

	/** Signature-Agent values of the agents that sign their requests (Web Bot Auth). */
	const SIGNATURE_AGENTS = array( 'https://chatgpt.com', 'https://agent.bot.goog' );

	/** Sites of AI assistants, as a Referer host. */
	const ASSISTANT_HOSTS = array(
		'chatgpt.com',
		'chat.openai.com',
		'perplexity.ai',
		'claude.ai',
		'gemini.google.com',
		'bard.google.com',
		'copilot.microsoft.com',
		'copilot.cloud.microsoft',
		'chat.deepseek.com',
		'grok.com',
		'meta.ai',
		'you.com',
		'phind.com',
		'doubao.com',
		'kimi.com',
		'kimi.moonshot.cn',
		'chat.mistral.ai',
	);

	/** utm_source values the assistants add to the links they show. */
	const ASSISTANT_UTMS = array( 'chatgpt', 'chatgpt.com', 'openai', 'perplexity', 'perplexity.ai', 'claude', 'claude.ai', 'gemini', 'copilot', 'copilot.com', 'deepseek', 'grok', 'x.ai', 'phind', 'kimi' );

	/** @var Mentazia_GEO_AI_Traffic|null */
	private static $instance = null;

	public static function instance() {
		if ( null === self::$instance ) {
			self::$instance = new self();
		}
		return self::$instance;
	}

	public function register() {
		add_filter( 'cron_schedules', array( __CLASS__, 'cron_schedules' ) ); // phpcs:ignore WordPress.WP.CronInterval.CronSchedulesInterval -- five minutes is intended.
		add_action( self::CRON, array( __CLASS__, 'send_queue' ) );
		if ( ! self::enabled() ) {
			return;
		}
		// Updates don't run the activation hook, so the table is checked here too (one autoloaded option).
		self::maybe_install();
		add_action( 'init', array( __CLASS__, 'schedule' ) );
		add_action( 'shutdown', array( $this, 'record' ), 0 );
	}

	public static function cron_schedules( $schedules ) {
		$schedules[ self::SCHEDULE ] = array(
			'interval' => 5 * MINUTE_IN_SECONDS,
			'display'  => 'Mentazia GEO: every 5 minutes',
		);
		return $schedules;
	}

	public static function enabled() {
		$settings = Mentazia_GEO_Plugin::settings();
		return ! empty( $settings['ai_traffic'] ) && self::valid_key( isset( $settings['collect_key'] ) ? $settings['collect_key'] : '' );
	}

	public static function valid_key( $key ) {
		return 1 === preg_match( '/^mzk_[A-Za-z0-9_-]{43}$/', (string) $key );
	}

	public static function schedule() {
		if ( ! wp_next_scheduled( self::CRON ) ) {
			wp_schedule_event( time() + MINUTE_IN_SECONDS, self::SCHEDULE, self::CRON );
		}
	}

	public static function unschedule() {
		wp_clear_scheduled_hook( self::CRON );
	}

	/**
	 * The visitor's address, used only by Mentazia to check that a crawler comes
	 * from its owner's network, then dropped. A forwarding header is believed
	 * only from whoever may set it: X-Forwarded-For (its last entry) when the
	 * connection comes from a proxy on a private network, CF-Connecting-IP when
	 * it comes from Cloudflare. Otherwise the connection's own address. Sites
	 * behind another setup can override it with the `mentazia_geo_client_ip` filter.
	 *
	 * @param array $server $_SERVER.
	 */
	public static function client_ip( array $server ) {
		$peer = self::normalize_ip( isset( $server['REMOTE_ADDR'] ) ? $server['REMOTE_ADDR'] : '' );
		if ( ! empty( $server['HTTP_X_FORWARDED_FOR'] ) && self::is_private( $peer ) ) {
			$parts = explode( ',', (string) $server['HTTP_X_FORWARDED_FOR'] );
			$peer  = self::normalize_ip( end( $parts ) );
		}
		$ip = $peer;
		if ( ! empty( $server['HTTP_CF_CONNECTING_IP'] ) && self::from_cloudflare( $peer ) ) {
			$ip = self::normalize_ip( $server['HTTP_CF_CONNECTING_IP'] );
		}
		$ip = function_exists( 'apply_filters' ) ? apply_filters( 'mentazia_geo_client_ip', $ip, $server ) : $ip;
		return false !== filter_var( $ip, FILTER_VALIDATE_IP ) ? $ip : '';
	}

	/** A valid address, with an IPv4-mapped IPv6 address written as IPv4; '' otherwise. */
	private static function normalize_ip( $ip ) {
		$ip = trim( (string) $ip );
		if ( 0 === stripos( $ip, '::ffff:' ) && false !== filter_var( substr( $ip, 7 ), FILTER_VALIDATE_IP, FILTER_FLAG_IPV4 ) ) {
			$ip = substr( $ip, 7 );
		}
		return false !== filter_var( $ip, FILTER_VALIDATE_IP ) ? $ip : '';
	}

	/** Loopback or private: a proxy on the same machine or network, which the public can't connect from. */
	private static function is_private( $ip ) {
		return '' !== $ip && false === filter_var( $ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE );
	}

	public static function from_cloudflare( $ip ) {
		if ( '' === $ip ) {
			return false;
		}
		$ranges = function_exists( 'apply_filters' ) ? apply_filters( 'mentazia_geo_cloudflare_ranges', self::CLOUDFLARE ) : self::CLOUDFLARE;
		foreach ( (array) $ranges as $range ) {
			if ( self::in_range( $ip, (string) $range ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Whether an address lies in a CIDR range, IPv4 or IPv6.
	 *
	 * @param string $ip    A valid address.
	 * @param string $range "network/bits".
	 */
	public static function in_range( $ip, $range ) {
		$parts = explode( '/', $range, 2 );
		if ( false === filter_var( $ip, FILTER_VALIDATE_IP ) || false === filter_var( $parts[0], FILTER_VALIDATE_IP ) ) {
			return false;
		}
		$address = inet_pton( $ip );
		$network = inet_pton( $parts[0] );
		if ( strlen( $address ) !== strlen( $network ) ) {
			return false;
		}
		$bits  = isset( $parts[1] ) ? max( 0, min( 8 * strlen( $address ), (int) $parts[1] ) ) : 8 * strlen( $address );
		$whole = intdiv( $bits, 8 );
		if ( substr( $address, 0, $whole ) !== substr( $network, 0, $whole ) ) {
			return false;
		}
		$rest = $bits % 8;
		if ( 0 === $rest ) {
			return true;
		}
		$mask = ( 0xff << ( 8 - $rest ) ) & 0xff;
		return ( ord( $address[ $whole ] ) & $mask ) === ( ord( $network[ $whole ] ) & $mask );
	}

	public static function is_crawler( $user_agent ) {
		$ua = strtolower( (string) $user_agent );
		if ( '' === $ua ) {
			return false;
		}
		foreach ( self::CRAWLERS as $token ) {
			if ( false !== strpos( $ua, $token ) ) {
				return true;
			}
		}
		return false;
	}

	/** Whether a Signature-Agent header names one of the signing agents Mentazia knows. */
	public static function is_signed_agent( $signature_agent ) {
		$agent = (string) $signature_agent;
		if ( '' === $agent ) {
			return false;
		}
		foreach ( self::SIGNATURE_AGENTS as $known ) {
			if ( false !== strpos( $agent, $known ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * The signature headers of a request from a signing agent, with the host, method and target they cover;
	 * null when the request is not signed by a known agent.
	 *
	 * @param array $server $_SERVER.
	 * @return array|null
	 */
	public static function signature( array $server ) {
		$agent = isset( $server['HTTP_SIGNATURE_AGENT'] ) ? (string) $server['HTTP_SIGNATURE_AGENT'] : '';
		if ( ! self::is_signed_agent( $agent ) || empty( $server['HTTP_SIGNATURE'] ) || empty( $server['HTTP_SIGNATURE_INPUT'] ) ) {
			return null;
		}
		$https = ( ! empty( $server['HTTPS'] ) && 'off' !== strtolower( (string) $server['HTTPS'] ) ) || ( isset( $server['HTTP_X_FORWARDED_PROTO'] ) && 'https' === strtolower( (string) $server['HTTP_X_FORWARDED_PROTO'] ) );
		return array(
			'signature' => substr( (string) $server['HTTP_SIGNATURE'], 0, 4096 ),
			'input'     => substr( (string) $server['HTTP_SIGNATURE_INPUT'], 0, 4096 ),
			'agent'     => substr( $agent, 0, 500 ),
			'authority' => isset( $server['HTTP_HOST'] ) ? substr( (string) $server['HTTP_HOST'], 0, 255 ) : '',
			'method'    => isset( $server['REQUEST_METHOD'] ) ? substr( (string) $server['REQUEST_METHOD'], 0, 10 ) : 'GET',
			'target'    => isset( $server['REQUEST_URI'] ) ? substr( (string) $server['REQUEST_URI'], 0, 2000 ) : '/',
			'scheme'    => $https ? 'https' : 'http',
		);
	}

	private static function bare_host( $host ) {
		$host = strtolower( (string) $host );
		return 0 === strpos( $host, 'www.' ) ? substr( $host, 4 ) : $host;
	}

	/** The utm_source of the request when it names an AI assistant, else ''. */
	public static function assistant_utm( $uri ) {
		$query = (string) wp_parse_url( (string) $uri, PHP_URL_QUERY );
		if ( '' === $query ) {
			return '';
		}
		parse_str( $query, $params );
		$utm = isset( $params['utm_source'] ) && is_string( $params['utm_source'] ) ? self::bare_host( $params['utm_source'] ) : '';
		return in_array( $utm, self::ASSISTANT_UTMS, true ) || in_array( $utm, self::ASSISTANT_HOSTS, true ) ? $utm : '';
	}

	public static function from_assistant( $referer ) {
		$host = self::bare_host( wp_parse_url( (string) $referer, PHP_URL_HOST ) );
		if ( '' === $host ) {
			return false;
		}
		foreach ( self::ASSISTANT_HOSTS as $known ) {
			if ( $host === $known || substr( $host, -strlen( $known ) - 1 ) === '.' . $known ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * The event for one request, or null when it is neither an AI crawler nor a
	 * visit from an AI. Only the path is kept (no query string, so no personal
	 * data that forms put there), the referrer is cut to its origin.
	 *
	 * @param array $request ua, ip, uri, status, bytes, referer, time, and optionally ms and sig (see signature()).
	 * @return array|null
	 */
	public static function build_event( array $request ) {
		$sig = isset( $request['sig'] ) && is_array( $request['sig'] ) ? $request['sig'] : null;
		$path = (string) wp_parse_url( (string) $request['uri'], PHP_URL_PATH );
		$path = '' === $path ? '/' : substr( $path, 0, 1000 );
		$time = gmdate( 'c', (int) $request['time'] );
		$id   = function_exists( 'wp_generate_uuid4' ) ? wp_generate_uuid4() : bin2hex( random_bytes( 16 ) );
		if ( self::is_crawler( $request['ua'] ) || null !== $sig ) {
			$event = array(
				'type'   => 'crawl',
				'id'     => $id,
				'ts'     => $time,
				'ua'     => substr( (string) $request['ua'], 0, 500 ),
				'url'    => $path,
				'status' => max( 100, min( 599, (int) $request['status'] ) ),
				'bytes'  => max( 0, (int) $request['bytes'] ),
			);
			if ( '' !== $request['ip'] ) {
				$event['ip'] = $request['ip'];
			}
			if ( isset( $request['ms'] ) && $request['ms'] >= 0 ) {
				$event['ms'] = (int) round( $request['ms'] );
			}
			if ( null !== $sig ) {
				$event['sig'] = $sig;
			}
			return $event;
		}
		$utm = self::assistant_utm( $request['uri'] );
		if ( ! self::from_assistant( $request['referer'] ) && '' === $utm ) {
			return null;
		}
		$scheme = wp_parse_url( (string) $request['referer'], PHP_URL_SCHEME );
		$host   = wp_parse_url( (string) $request['referer'], PHP_URL_HOST );
		return array(
			'type'     => 'visit',
			'id'       => $id,
			'ts'       => $time,
			'referrer' => $scheme && $host ? $scheme . '://' . $host : '',
			'url'      => $path . ( '' !== $utm ? '?utm_source=' . rawurlencode( $utm ) : '' ),
		);
	}

	private static function response_bytes() {
		foreach ( headers_list() as $header ) {
			if ( 0 === stripos( $header, 'Content-Length:' ) ) {
				return (int) trim( substr( $header, 15 ) );
			}
		}
		return 0;
	}

	/** At the end of each front-end request: queue it if it is AI traffic. */
	public function record() {
		if ( is_admin() || wp_doing_cron() || wp_doing_ajax() || ( defined( 'WP_CLI' ) && WP_CLI ) || empty( $_SERVER['REQUEST_URI'] ) ) {
			return;
		}
		$server = wp_unslash( $_SERVER ); // phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- values are validated in build_event and on the Mentazia server.
		$status = http_response_code();
		$event  = self::build_event(
			array(
				'ua'      => isset( $server['HTTP_USER_AGENT'] ) ? (string) $server['HTTP_USER_AGENT'] : '',
				'ip'      => self::client_ip( $server ),
				'uri'     => (string) $server['REQUEST_URI'],
				'status'  => $status ? $status : 200,
				'bytes'   => self::response_bytes(),
				'referer' => isset( $server['HTTP_REFERER'] ) ? (string) $server['HTTP_REFERER'] : '',
				'time'    => time(),
				'ms'      => isset( $server['REQUEST_TIME_FLOAT'] ) ? ( microtime( true ) - (float) $server['REQUEST_TIME_FLOAT'] ) * 1000 : -1,
				'sig'     => self::signature( $server ),
			)
		);
		if ( null !== $event ) {
			self::enqueue( $event, self::client_ip( $server ) );
		}
	}

	public static function table() {
		global $wpdb;
		return $wpdb->prefix . self::TABLE;
	}

	/** Creates (or updates) the queue table, then moves in any queue left in the old option. */
	public static function install() {
		global $wpdb;
		if ( ! function_exists( 'dbDelta' ) ) {
			require_once ABSPATH . 'wp-admin/includes/upgrade.php';
		}
		$table = self::table();
		dbDelta(
			"CREATE TABLE {$table} (
				id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
				created_at int(10) unsigned NOT NULL,
				client char(32) NOT NULL DEFAULT '',
				payload text NOT NULL,
				PRIMARY KEY  (id),
				KEY client_time (client,created_at)
			) {$wpdb->get_charset_collate()};"
		);
		update_option( self::DB_OPTION, self::DB_VERSION );
		$old = get_option( self::QUEUE );
		if ( is_array( $old ) ) {
			foreach ( array_slice( $old, -self::MAX_QUEUE ) as $event ) {
				if ( is_array( $event ) ) {
					self::insert( $event, '', time() );
				}
			}
		}
		delete_option( self::QUEUE );
	}

	public static function maybe_install() {
		if ( self::DB_VERSION !== get_option( self::DB_OPTION ) ) {
			self::install();
		}
	}

	private static function insert( array $event, $client, $now ) {
		global $wpdb;
		return (bool) $wpdb->insert( // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery -- the plugin's own queue table.
			self::table(),
			array(
				'created_at' => (int) $now,
				'client'     => (string) $client,
				'payload'    => wp_json_encode( $event ),
			),
			array( '%d', '%s', '%s' )
		);
	}

	/** Events waiting to be sent. */
	public static function pending() {
		global $wpdb;
		$table = self::table();
		return (int) $wpdb->get_var( "SELECT COUNT(*) FROM {$table}" ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- own table, no input.
	}

	/**
	 * Adds an event, unless its client already sent its share this minute. Past
	 * the cap, the oldest are dropped rather than the site's database growing.
	 *
	 * @param array  $event  The event.
	 * @param string $client The client's address, used only to limit its share, and stored hashed.
	 * @param int    $now    Unix time.
	 * @return bool Whether it was queued.
	 */
	public static function enqueue( array $event, $client = '', $now = null ) {
		global $wpdb;
		$now   = null === $now ? time() : (int) $now;
		$table = self::table();
		$key   = '' === (string) $client ? '' : substr( hash( 'sha256', (string) $client ), 0, 32 );
		if ( '' !== $key ) {
			$recent = (int) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM {$table} WHERE client = %s AND created_at > %d", $key, $now - MINUTE_IN_SECONDS ) ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- own table.
			if ( $recent >= self::PER_CLIENT_PER_MINUTE ) {
				return false;
			}
		}
		if ( ! self::insert( $event, $key, $now ) ) {
			return false;
		}
		$size = self::pending();
		if ( $size > self::MAX_QUEUE ) {
			$cut = (int) $wpdb->get_var( $wpdb->prepare( "SELECT id FROM {$table} ORDER BY id DESC LIMIT 1 OFFSET %d", self::MAX_QUEUE ) ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- own table.
			$wpdb->query( $wpdb->prepare( "DELETE FROM {$table} WHERE id <= %d", $cut ) ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- own table.
		}
		if ( $size >= self::BATCH ) {
			// WordPress ignores a duplicate within ten minutes, so a busy site asks only once.
			wp_schedule_single_event( time(), self::CRON );
		}
		return true;
	}

	/** Empties the queue. */
	public static function clear() {
		global $wpdb;
		$table = self::table();
		$wpdb->query( "DELETE FROM {$table}" ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- own table, no input.
	}

	/**
	 * Sends up to one batch. Sent events leave the queue on success; on failure
	 * they stay for the next run, and the Mentazia server ignores any it has
	 * already received. Events queued meanwhile are never touched.
	 *
	 * @return int|null HTTP status, or null when there was nothing to send.
	 */
	public static function send_queue() {
		global $wpdb;
		$settings = Mentazia_GEO_Plugin::settings();
		if ( self::DB_VERSION !== get_option( self::DB_OPTION ) || ! self::valid_key( isset( $settings['collect_key'] ) ? $settings['collect_key'] : '' ) ) {
			return null;
		}
		$table = self::table();
		$rows  = $wpdb->get_results( $wpdb->prepare( "SELECT id, payload FROM {$table} ORDER BY id ASC LIMIT %d", self::BATCH ), ARRAY_A ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- own table.
		if ( ! $rows ) {
			return null;
		}
		$ids    = array();
		$events = array();
		foreach ( $rows as $row ) {
			$ids[] = (int) $row['id'];
			$event = json_decode( (string) $row['payload'], true );
			if ( is_array( $event ) ) {
				$events[] = $event;
			}
		}
		$base     = Mentazia_GEO_Remote::api_base( $settings['api_base'] );
		$response = wp_remote_post(
			( $base ? $base : Mentazia_GEO_Remote::DEFAULT_API ) . self::PATH,
			array(
				'timeout' => 15,
				'headers' => array(
					'Authorization' => 'Bearer ' . $settings['collect_key'],
					'Content-Type'  => 'application/json; charset=utf-8',
					'User-Agent'    => 'MentaziaGEO-WordPress/' . MENTAZIA_GEO_VERSION,
				),
				'body'    => wp_json_encode( array( 'events' => $events ) ),
			)
		);
		$status = is_wp_error( $response ) ? 0 : (int) wp_remote_retrieve_response_code( $response );
		if ( $status >= 200 && $status < 300 ) {
			$wpdb->query( "DELETE FROM {$table} WHERE id IN (" . implode( ',', $ids ) . ')' ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery, WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQL.NotPrepared -- own table, integer ids.
		}
		update_option(
			self::LAST,
			array(
				'at'     => time(),
				'count'  => count( $events ),
				'status' => $status,
			),
			false
		);
		return $status;
	}

	/**
	 * Cleans this feature's settings on top of what the admin page already kept.
	 * An empty key field keeps the saved key, so it is never sent back to the browser.
	 */
	public static function sanitize( array $input, array $current, array $clean ) {
		$clean['ai_traffic'] = ! empty( $input['ai_traffic'] );
		$key                 = isset( $input['collect_key'] ) ? trim( sanitize_text_field( $input['collect_key'] ) ) : '';
		$saved               = isset( $current['collect_key'] ) ? $current['collect_key'] : '';
		if ( '' !== $key && ! self::valid_key( $key ) ) {
			add_settings_error( Mentazia_GEO_Plugin::OPTION, 'collect_key', __( 'This collection key is not valid: copy it again from Mentazia.', 'mentazia-geo' ) );
			$key = '';
		}
		$clean['collect_key'] = ! empty( $input['forget_collect_key'] ) ? '' : ( '' !== $key ? $key : $saved );
		if ( ! $clean['ai_traffic'] || '' === $clean['collect_key'] ) {
			self::unschedule();
			if ( self::DB_VERSION === get_option( self::DB_OPTION ) ) {
				self::clear();
			}
		}
		return Mentazia_GEO_Orders::sanitize( $input, $clean );
	}

	/** The "AI traffic" section of the settings form. */
	public static function render_settings( array $settings, $name ) {
		$saved = ! empty( $settings['collect_key'] );
		$last    = get_option( self::LAST );
		$pending = self::DB_VERSION === get_option( self::DB_OPTION ) ? self::pending() : 0;
		?>
		<h2><?php esc_html_e( 'AI traffic (optional)', 'mentazia-geo' ); ?></h2>
		<p><?php esc_html_e( 'Sends Mentazia the visits of AI crawlers and of visitors coming from an AI assistant, so you can follow them day by day. No cookie, nothing about other visitors.', 'mentazia-geo' ); ?></p>
		<table class="form-table" role="presentation">
			<tr><th scope="row"><?php esc_html_e( 'Tracking', 'mentazia-geo' ); ?></th><td>
				<label><input type="checkbox" name="<?php echo esc_attr( $name ); ?>[ai_traffic]" value="1" <?php checked( ! empty( $settings['ai_traffic'] ) ); ?>> <?php esc_html_e( 'Send AI crawler visits and visits from AI to Mentazia', 'mentazia-geo' ); ?></label>
				<?php if ( is_array( $last ) ) : ?>
					<p class="description">
						<?php
						/* translators: 1: number of events, 2: date, 3: HTTP status. */
						printf( esc_html__( 'Last send: %1$s event(s), %2$s (status %3$s)', 'mentazia-geo' ), esc_html( (string) $last['count'] ), esc_html( wp_date( get_option( 'date_format' ) . ' ' . get_option( 'time_format' ), (int) $last['at'] ) ), esc_html( (string) $last['status'] ) );
						?>
						<?php if ( $pending > 0 ) : ?>
							<br>
							<?php
							/* translators: %s: number of events waiting. */
							printf( esc_html__( '%s event(s) waiting to be sent.', 'mentazia-geo' ), esc_html( (string) $pending ) );
							?>
						<?php endif; ?>
					</p>
				<?php endif; ?>
			</td></tr>
			<tr><th scope="row"><label for="mentazia-collect-key"><?php esc_html_e( 'Collection key', 'mentazia-geo' ); ?></label></th><td>
				<input id="mentazia-collect-key" type="password" class="regular-text code" autocomplete="off" name="<?php echo esc_attr( $name ); ?>[collect_key]" value="" placeholder="<?php echo $saved ? esc_attr__( 'Saved. Leave empty to keep it.', 'mentazia-geo' ) : 'mzk_…'; ?>">
				<?php if ( $saved ) : ?>
					<br><label><input type="checkbox" name="<?php echo esc_attr( $name ); ?>[forget_collect_key]" value="1"> <?php esc_html_e( 'Delete the saved collection key', 'mentazia-geo' ); ?></label>
				<?php endif; ?>
				<p class="description"><?php esc_html_e( 'Mentazia → your brand → AI traffic → Installation.', 'mentazia-geo' ); ?></p>
			</td></tr>
			<?php Mentazia_GEO_Orders::render_settings( $settings, $name ); ?>
		</table>
		<?php
	}
}
