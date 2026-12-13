<?php
/**
 * AI traffic: records, on the server, the requests of AI crawlers (GPTBot,
 * ChatGPT-User, ClaudeBot, PerplexityBot…) and the visits that come from an AI
 * assistant (ChatGPT, Perplexity, Gemini…), queues them, and sends them to
 * Mentazia in batches from WP-Cron, so no visitor ever waits for it. Off by
 * default; needs the brand's collection key. No cookie is set, no visitor
 * identifier is kept, and nothing is recorded for ordinary visitors.
 *
 * @package Mentazia_GEO
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Mentazia_GEO_AI_Traffic {

	const QUEUE     = 'mentazia_geo_ai_queue';
	const LAST      = 'mentazia_geo_ai_last';
	const CRON      = 'mentazia_geo_ai_send';
	const SCHEDULE  = 'mentazia_geo_five_minutes';
	const MAX_QUEUE = 2000;
	const BATCH     = 500;
	const PATH      = '/api/collect/v1/events';

	/** User-agent tokens of the AI crawlers, as the Mentazia server recognizes them. */
	const CRAWLERS = array(
		'oai-searchbot',
		'chatgpt-user',
		'gptbot',
		'claude-searchbot',
		'claude-user',
		'claudebot',
		'perplexitybot',
		'perplexity-user',
		'googlebot',
		'google-extended',
		'bingbot',
		'applebot-extended',
		'meta-externalagent',
		'meta-externalfetcher',
		'ccbot',
		'mistralai-user',
		'duckassistbot',
		'bytespider',
		'amazonbot',
	);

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
	 * from its owner's network, then dropped. Cloudflare's header first, then the
	 * address the nearest proxy added, then the connection's. Sites behind
	 * another setup can override it with the `mentazia_geo_client_ip` filter.
	 *
	 * @param array $server $_SERVER.
	 */
	public static function client_ip( array $server ) {
		$ip = '';
		if ( ! empty( $server['HTTP_CF_CONNECTING_IP'] ) ) {
			$ip = (string) $server['HTTP_CF_CONNECTING_IP'];
		} elseif ( ! empty( $server['HTTP_X_FORWARDED_FOR'] ) ) {
			$parts = explode( ',', (string) $server['HTTP_X_FORWARDED_FOR'] );
			$ip    = trim( (string) end( $parts ) );
		} elseif ( ! empty( $server['REMOTE_ADDR'] ) ) {
			$ip = (string) $server['REMOTE_ADDR'];
		}
		$ip = function_exists( 'apply_filters' ) ? apply_filters( 'mentazia_geo_client_ip', $ip, $server ) : $ip;
		return false !== filter_var( $ip, FILTER_VALIDATE_IP ) ? $ip : '';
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
	 * @param array $request ua, ip, uri, status, bytes, referer, time.
	 * @return array|null
	 */
	public static function build_event( array $request ) {
		$path = (string) wp_parse_url( (string) $request['uri'], PHP_URL_PATH );
		$path = '' === $path ? '/' : substr( $path, 0, 1000 );
		$time = gmdate( 'c', (int) $request['time'] );
		$id   = function_exists( 'wp_generate_uuid4' ) ? wp_generate_uuid4() : bin2hex( random_bytes( 16 ) );
		if ( self::is_crawler( $request['ua'] ) ) {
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
			)
		);
		if ( null !== $event ) {
			self::enqueue( $event );
		}
	}

	/** Adds an event; past the cap, the oldest are dropped rather than the site's database growing. */
	public static function enqueue( array $event ) {
		$queue   = get_option( self::QUEUE, array() );
		$queue   = is_array( $queue ) ? $queue : array();
		$queue[] = $event;
		if ( count( $queue ) > self::MAX_QUEUE ) {
			$queue = array_slice( $queue, -self::MAX_QUEUE );
		}
		update_option( self::QUEUE, $queue, false );
		if ( count( $queue ) >= self::BATCH ) {
			// WordPress ignores a duplicate within ten minutes, so a busy site asks only once.
			wp_schedule_single_event( time(), self::CRON );
		}
	}

	/**
	 * Sends up to one batch. Sent events leave the queue on success; on failure
	 * they stay for the next run, and the Mentazia server ignores any it has
	 * already received.
	 *
	 * @return int|null HTTP status, or null when there was nothing to send.
	 */
	public static function send_queue() {
		$settings = Mentazia_GEO_Plugin::settings();
		$queue    = get_option( self::QUEUE, array() );
		if ( ! is_array( $queue ) || ! $queue || ! self::valid_key( isset( $settings['collect_key'] ) ? $settings['collect_key'] : '' ) ) {
			return null;
		}
		$base     = Mentazia_GEO_Remote::api_base( $settings['api_base'] );
		$batch    = array_slice( $queue, 0, self::BATCH );
		$response = wp_remote_post(
			( $base ? $base : Mentazia_GEO_Remote::DEFAULT_API ) . self::PATH,
			array(
				'timeout' => 15,
				'headers' => array(
					'Authorization' => 'Bearer ' . $settings['collect_key'],
					'Content-Type'  => 'application/json; charset=utf-8',
					'User-Agent'    => 'MentaziaGEO-WordPress/' . MENTAZIA_GEO_VERSION,
				),
				'body'    => wp_json_encode( array( 'events' => array_values( $batch ) ) ),
			)
		);
		$status = is_wp_error( $response ) ? 0 : (int) wp_remote_retrieve_response_code( $response );
		if ( $status >= 200 && $status < 300 ) {
			update_option( self::QUEUE, array_slice( get_option( self::QUEUE, array() ), count( $batch ) ), false );
		}
		update_option(
			self::LAST,
			array(
				'at'     => time(),
				'count'  => count( $batch ),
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
			delete_option( self::QUEUE );
		}
		return $clean;
	}

	/** The "AI traffic" section of the settings form. */
	public static function render_settings( array $settings, $name ) {
		$saved = ! empty( $settings['collect_key'] );
		$last  = get_option( self::LAST );
		$queue = get_option( self::QUEUE, array() );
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
						<?php if ( is_array( $queue ) && $queue ) : ?>
							<br>
							<?php
							/* translators: %s: number of events waiting. */
							printf( esc_html__( '%s event(s) waiting to be sent.', 'mentazia-geo' ), esc_html( (string) count( $queue ) ) );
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
		</table>
		<?php
	}
}
