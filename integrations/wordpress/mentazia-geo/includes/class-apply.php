<?php
/**
 * Changes Mentazia applies on request: structured data, FAQ blocks, pages,
 * titles and descriptions, llms.txt, robots.txt rules, redirects and a
 * WooCommerce product feed. Mentazia signs every request with the secret the
 * site admin pasted (HMAC-SHA256, timestamp and single-use nonce); nothing is
 * accepted while "Accept changes from Mentazia" is off; content is saved as a
 * draft unless the admin also allowed publishing. Each change keeps what it
 * replaced, so it can be undone from Mentazia or from this site, and every
 * request is written to the log shown in Settings → Mentazia GEO.
 *
 * @package Mentazia_GEO
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Mentazia_GEO_Apply {

	const NS          = 'mentazia-geo/v1';
	const SECRET      = 'mentazia_geo_apply_secret';
	const CHANGES     = 'mentazia_geo_changes';
	const LOG         = 'mentazia_geo_apply_log';
	const NONCES      = 'mentazia_geo_apply_nonces';
	const RATE        = 'mentazia_geo_apply_rate';
	const SITE_JSONLD = 'mentazia_geo_jsonld';
	const HOME_META   = 'mentazia_geo_home_meta';
	const LLMS        = 'mentazia_geo_llms_override';
	const ROBOTS      = 'mentazia_geo_robots_rules';
	const REDIRECTS   = 'mentazia_geo_redirects';
	const FEED        = 'mentazia_geo_feed';

	const META_JSONLD = '_mentazia_geo_jsonld';
	const META_FAQ    = '_mentazia_geo_faq';
	const META_APPEND = '_mentazia_geo_append';
	const META_TITLE  = '_mentazia_geo_title';
	const META_DESC   = '_mentazia_geo_description';

	const CODE_PREFIX   = 'mzwp1_';
	const WINDOW        = 300;
	const MAX_BODY      = 262144;
	const MAX_JSONLD    = 32000;
	const MAX_HTML      = 200000;
	const MAX_LLMS      = 100000;
	const MAX_FAQ       = 30;
	const MAX_CHANGES   = 1000;
	const MAX_REDIRECTS = 500;
	const MAX_LOG       = 200;
	const MAX_NONCES    = 2000;
	const MAX_PER_HOUR  = 120;

	/** @var string|null The nonce of the request whose signature was checked, to sign the answer. */
	private static $nonce = null;

	/** @var array<string,string> Each kind of change, and the method that applies it. */
	private static $ops = array(
		'jsonld'         => 'op_jsonld',
		'local-business' => 'op_local_business',
		'faq'            => 'op_faq',
		'page'           => 'op_page',
		'page-update'    => 'op_page_update',
		'meta'           => 'op_meta',
		'llms-txt'       => 'op_llms',
		'robots-rules'   => 'op_robots',
		'redirect'       => 'op_redirect',
		'product-feed'   => 'op_feed',
	);

	public static function register() {
		add_action( 'rest_api_init', array( __CLASS__, 'routes' ) );
		add_filter( 'rest_pre_serve_request', array( __CLASS__, 'serve' ), 10, 4 );
		Mentazia_GEO_Apply_Output::register();
	}

	/** The site admin's switch: off, Mentazia can change nothing and nothing it changed is shown. */
	public static function enabled() {
		$settings = Mentazia_GEO_Plugin::settings();
		return ! empty( $settings['apply_enabled'] ) && '' !== self::secret();
	}

	public static function publish_allowed() {
		$settings = Mentazia_GEO_Plugin::settings();
		return ! empty( $settings['apply_publish'] );
	}

	public static function secret() {
		$secret = get_option( self::SECRET, '' );
		return is_string( $secret ) ? $secret : '';
	}

	/**
	 * The secret from a pasted connection code, or null when the code is malformed.
	 *
	 * @param string $code As pasted.
	 */
	public static function secret_from_code( $code ) {
		$code = trim( (string) $code );
		if ( 0 !== strpos( $code, self::CODE_PREFIX ) ) {
			return null;
		}
		$secret = substr( $code, strlen( self::CODE_PREFIX ) );
		return preg_match( '/^[A-Za-z0-9_-]{43}$/', $secret ) ? $secret : null;
	}

	/** Which SEO plugin owns titles, descriptions and structured data: yoast, rank-math or ''. */
	public static function seo_plugin() {
		$found = '';
		if ( defined( 'WPSEO_VERSION' ) ) {
			$found = 'yoast';
		} elseif ( defined( 'RANK_MATH_VERSION' ) ) {
			$found = 'rank-math';
		}
		return (string) apply_filters( 'mentazia_geo_seo_plugin', $found );
	}

	public static function woocommerce() {
		return class_exists( 'WooCommerce' ) && function_exists( 'wc_get_products' );
	}

	public static function routes() {
		foreach ( array( 'status', 'apply', 'revert' ) as $route ) {
			register_rest_route(
				self::NS,
				'/' . $route,
				array(
					'methods'             => 'POST',
					'callback'            => array( __CLASS__, 'handle_' . $route ),
					'permission_callback' => array( __CLASS__, 'authorize' ),
				)
			);
		}
	}

	// --- Signature ---------------------------------------------------------------

	public static function canonical( $timestamp, $nonce, $method, $route, $body ) {
		return implode( "\n", array( 'v1', $timestamp, $nonce, strtoupper( $method ), $route, hash( 'sha256', $body ) ) );
	}

	public static function sign_response( $secret, $nonce, $body ) {
		return hash_hmac( 'sha256', implode( "\n", array( 'v1-response', $nonce, hash( 'sha256', $body ) ) ), $secret );
	}

	private static function refuse( $code, $message, $status ) {
		return new WP_Error( $code, $message, array( 'status' => $status ) );
	}

	/**
	 * Checks the signature, the clock, the nonce, the switch and the rate, in that order.
	 *
	 * @param WP_REST_Request $request The request.
	 * @param int|null        $now     Current time, for tests.
	 * @return true|WP_Error
	 */
	public static function authorize( $request, $now = null ) {
		$now    = null === $now ? time() : (int) $now;
		$secret = self::secret();
		if ( '' === $secret ) {
			return self::refuse( 'mentazia_not_paired', __( 'This site is not connected to Mentazia.', 'mentazia-geo' ), 401 );
		}
		$body = (string) $request->get_body();
		if ( strlen( $body ) > self::MAX_BODY ) {
			return self::refuse( 'mentazia_too_large', __( 'The request is too large.', 'mentazia-geo' ), 413 );
		}
		$timestamp = (string) $request->get_header( 'x_mentazia_timestamp' );
		$nonce     = (string) $request->get_header( 'x_mentazia_nonce' );
		$signature = (string) $request->get_header( 'x_mentazia_signature' );
		if ( ! ctype_digit( $timestamp ) || ! preg_match( '/^[a-f0-9]{16,64}$/', $nonce ) || ! preg_match( '/^[a-f0-9]{64}$/', $signature ) ) {
			return self::refuse( 'mentazia_signature', __( 'The request is not signed.', 'mentazia-geo' ), 401 );
		}
		$expected = hash_hmac( 'sha256', self::canonical( $timestamp, $nonce, $request->get_method(), $request->get_route(), $body ), $secret );
		if ( ! hash_equals( $expected, $signature ) ) {
			return self::refuse( 'mentazia_signature', __( 'The signature does not match: paste the connection code again.', 'mentazia-geo' ), 401 );
		}
		if ( abs( $now - (int) $timestamp ) > self::WINDOW ) {
			return self::refuse( 'mentazia_clock', __( 'The request has expired. Check the server clock.', 'mentazia-geo' ), 401 );
		}
		if ( ! self::remember_nonce( $nonce, $now ) ) {
			return self::refuse( 'mentazia_replay', __( 'This request was already received.', 'mentazia-geo' ), 409 );
		}
		self::$nonce = $nonce;
		if ( '/' . self::NS . '/status' !== $request->get_route() && ! self::enabled() ) {
			self::log( '', '', 'refused', __( 'Changes from Mentazia are turned off.', 'mentazia-geo' ) );
			return self::refuse( 'mentazia_disabled', __( 'Changes from Mentazia are turned off on this site.', 'mentazia-geo' ), 403 );
		}
		if ( ! self::take_slot( $now ) ) {
			return self::refuse( 'mentazia_rate', __( 'Too many requests. Try again later.', 'mentazia-geo' ), 429 );
		}
		return true;
	}

	private static function remember_nonce( $nonce, $now ) {
		$seen = get_option( self::NONCES, array() );
		$seen = is_array( $seen ) ? $seen : array();
		$seen = array_filter(
			$seen,
			function ( $expires ) use ( $now ) {
				return (int) $expires > $now;
			}
		);
		if ( isset( $seen[ $nonce ] ) ) {
			return false;
		}
		$seen[ $nonce ] = $now + 2 * self::WINDOW;
		if ( count( $seen ) > self::MAX_NONCES ) {
			asort( $seen );
			$seen = array_slice( $seen, -self::MAX_NONCES, null, true );
		}
		update_option( self::NONCES, $seen, false );
		return true;
	}

	private static function take_slot( $now ) {
		$hour = (int) floor( $now / 3600 );
		$rate = get_option( self::RATE, array() );
		$rate = is_array( $rate ) && isset( $rate['hour'] ) && (int) $rate['hour'] === $hour ? $rate : array(
			'hour'  => $hour,
			'count' => 0,
		);
		if ( (int) $rate['count'] >= self::MAX_PER_HOUR ) {
			return false;
		}
		++$rate['count'];
		update_option( self::RATE, $rate, false );
		return true;
	}

	/**
	 * Answers our routes ourselves, so the signature covers the exact bytes sent,
	 * and errors come back as { ok: false, code, message } like everything else.
	 */
	public static function serve( $served, $result, $request, $server ) {
		if ( $served || 0 !== strpos( (string) $request->get_route(), '/' . self::NS . '/' ) ) {
			return $served;
		}
		$data = $result->get_data();
		if ( $result->get_status() >= 400 && is_array( $data ) && isset( $data['code'] ) ) {
			$data = array(
				'ok'      => false,
				'code'    => (string) $data['code'],
				'message' => isset( $data['message'] ) ? (string) $data['message'] : '',
			);
		}
		$body = (string) wp_json_encode( $data );
		if ( null !== self::$nonce && '' !== self::secret() ) {
			header( 'X-Mentazia-Signature: ' . self::sign_response( self::secret(), self::$nonce, $body ) );
		}
		header( 'Cache-Control: no-store' );
		echo $body; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- JSON for Mentazia's API client.
		return true;
	}

	// --- Routes ------------------------------------------------------------------

	public static function handle_status( $request ) {
		$changes = self::changes();
		return array(
			'ok'              => true,
			'version'         => MENTAZIA_GEO_VERSION,
			'home_url'        => home_url( '/' ),
			'apply_enabled'   => self::enabled(),
			'publish_allowed' => self::publish_allowed(),
			'yoast'           => 'yoast' === self::seo_plugin(),
			'rank_math'       => 'rank-math' === self::seo_plugin(),
			'woocommerce'     => self::woocommerce(),
			'changes'         => array_values( array_keys( $changes ) ),
		);
	}

	private static function error( $code, $message ) {
		return new WP_Error( $code, $message, array( 'status' => 422 ) );
	}

	/**
	 * Applies (or, with dry_run, describes) one change. The same change sent twice
	 * is a no-op; a new version of it first undoes the old one, so the backup
	 * always holds what the site had before Mentazia.
	 *
	 * @param WP_REST_Request $request The request.
	 */
	public static function handle_apply( $request ) {
		$params = $request->get_json_params();
		$params = is_array( $params ) ? $params : array();
		$id     = isset( $params['change_id'] ) ? (string) $params['change_id'] : '';
		$kind   = isset( $params['kind'] ) ? (string) $params['kind'] : '';
		$mode   = isset( $params['mode'] ) && 'publish' === $params['mode'] ? 'publish' : 'draft';
		$dry    = ! empty( $params['dry_run'] );
		$data   = isset( $params['data'] ) && is_array( $params['data'] ) ? $params['data'] : null;
		if ( ! preg_match( '/^[A-Za-z0-9-]{8,64}$/', $id ) || ! isset( self::$ops[ $kind ] ) || null === $data ) {
			return self::error( 'mentazia_invalid', __( 'This change is not valid.', 'mentazia-geo' ) );
		}
		$result = self::apply_change( $id, $kind, $mode, $data, $dry );
		if ( is_wp_error( $result ) ) {
			if ( ! $dry ) {
				self::log( $id, $kind, 'refused', $result->get_error_message() );
			}
			return $result;
		}
		return array_merge( array( 'ok' => true ), $result );
	}

	public static function apply_change( $id, $kind, $mode, array $data, $dry = false ) {
		if ( 'publish' === $mode && ! self::publish_allowed() && self::is_content( $kind, $data ) ) {
			return new WP_Error( 'mentazia_publish_not_allowed', __( 'Publishing from Mentazia is not allowed on this site: the change can only be saved as a draft.', 'mentazia-geo' ), array( 'status' => 403 ) );
		}
		$hash    = hash( 'sha256', $kind . "\n" . $mode . "\n" . wp_json_encode( $data ) );
		$changes = self::changes();
		if ( isset( $changes[ $id ] ) && $changes[ $id ]['hash'] === $hash ) {
			return array_merge( $changes[ $id ]['result'], array( 'unchanged' => true ) );
		}
		if ( ! $dry && ! isset( $changes[ $id ] ) && count( $changes ) >= self::MAX_CHANGES ) {
			return self::error( 'mentazia_full', __( 'Too many changes from Mentazia on this site. Undo some first.', 'mentazia-geo' ) );
		}
		if ( ! $dry && isset( $changes[ $id ] ) ) {
			self::undo_change( $id, false );
		}
		$op = call_user_func( array( __CLASS__, self::$ops[ $kind ] ), $id, $data, $mode, $dry );
		if ( is_wp_error( $op ) ) {
			return $op;
		}
		$result = array_merge(
			array(
				'change_id' => $id,
				'status'    => $op['status'],
				'changes'   => $op['changes'],
			),
			isset( $op['extra'] ) ? $op['extra'] : array()
		);
		if ( $dry ) {
			return $result;
		}
		$changes        = self::changes();
		$changes[ $id ] = array(
			'id'     => $id,
			'kind'   => $kind,
			'hash'   => $hash,
			'status' => $op['status'],
			'target' => isset( $op['target'] ) ? (string) $op['target'] : '',
			'at'     => time(),
			'undo'   => $op['undo'],
			'result' => $result,
		);
		update_option( self::CHANGES, $changes, false );
		self::log( $id, $kind, 'applied', self::summary( $op['changes'] ) );
		return $result;
	}

	/** Visitors read it: a page, a FAQ, or a section added to a page. */
	public static function is_content( $kind, array $data ) {
		if ( 'page' === $kind || 'faq' === $kind ) {
			return true;
		}
		return 'page-update' === $kind && '' !== trim( isset( $data['append_html'] ) ? (string) $data['append_html'] : '' );
	}

	public static function handle_revert( $request ) {
		$params = $request->get_json_params();
		$id     = is_array( $params ) && isset( $params['change_id'] ) ? (string) $params['change_id'] : '';
		$done   = self::undo_change( $id, true );
		if ( is_wp_error( $done ) ) {
			return $done;
		}
		return array(
			'ok'      => true,
			'change_id' => $id,
			'changes' => $done,
		);
	}

	// --- Registry and log ----------------------------------------------------------

	public static function changes() {
		$changes = get_option( self::CHANGES, array() );
		return is_array( $changes ) ? $changes : array();
	}

	/**
	 * Puts back what the change replaced.
	 *
	 * @param string $id  Change id.
	 * @param bool   $log Whether to write the undo to the log (not when replaced by a new version).
	 * @return array|WP_Error The lines describing what was restored.
	 */
	public static function undo_change( $id, $log = true ) {
		$changes = self::changes();
		if ( ! isset( $changes[ $id ] ) ) {
			return new WP_Error( 'mentazia_unknown', __( 'This change is not applied on this site.', 'mentazia-geo' ), array( 'status' => 404 ) );
		}
		$entry = $changes[ $id ];
		Mentazia_GEO_Apply_Undo::undo( $id, $entry['kind'], (array) $entry['undo'] );
		$changes = self::changes();
		unset( $changes[ $id ] );
		update_option( self::CHANGES, $changes, false );
		$lines = isset( $entry['result']['changes'] ) ? self::reversed( $entry['result']['changes'] ) : array();
		if ( $log ) {
			self::log( $id, $entry['kind'], 'reverted', self::summary( $lines ) );
		}
		return $lines;
	}

	/** Newest first, so each change finds what it wrote and puts back what was there before it. */
	public static function undo_all() {
		foreach ( array_reverse( array_keys( self::changes() ) ) as $id ) {
			self::undo_change( (string) $id );
		}
	}

	/**
	 * When a change is undone after a newer one wrote over the same place, the
	 * place is left as the newer change made it, and the newer change inherits
	 * what was there before the older one, to put it back when it is undone.
	 *
	 * @param string   $id   The change being undone.
	 * @param callable $edit Given a later change's undo data and kind: its new undo data, or null when it wrote elsewhere.
	 * @return bool Whether a later change took over the backup.
	 */
	public static function hand_down( $id, $edit ) {
		$changes = self::changes();
		$later   = false;
		foreach ( $changes as $other => $entry ) {
			if ( (string) $other === (string) $id ) {
				$later = true;
				continue;
			}
			$undo = $later ? call_user_func( $edit, (array) $entry['undo'], (string) $entry['kind'] ) : null;
			if ( null !== $undo ) {
				$changes[ $other ]['undo'] = $undo;
				update_option( self::CHANGES, $changes, false );
				return true;
			}
		}
		return false;
	}

	private static function reversed( $lines ) {
		return array_map(
			function ( $line ) {
				return array(
					'label'  => isset( $line['label'] ) ? $line['label'] : '',
					'before' => isset( $line['after'] ) ? $line['after'] : null,
					'after'  => isset( $line['before'] ) ? $line['before'] : null,
				);
			},
			is_array( $lines ) ? $lines : array()
		);
	}

	private static function summary( $lines ) {
		$labels = array_filter( array_map( function ( $line ) {
			return isset( $line['label'] ) ? (string) $line['label'] : '';
		}, is_array( $lines ) ? $lines : array() ) );
		return implode( ', ', array_slice( $labels, 0, 5 ) );
	}

	public static function log( $id, $kind, $action, $summary ) {
		$log = get_option( self::LOG, array() );
		$log = is_array( $log ) ? $log : array();
		array_unshift(
			$log,
			array(
				'at'      => time(),
				'id'      => (string) $id,
				'kind'    => (string) $kind,
				'action'  => (string) $action,
				'summary' => substr( sanitize_text_field( (string) $summary ), 0, 300 ),
			)
		);
		update_option( self::LOG, array_slice( $log, 0, self::MAX_LOG ), false );
	}

	// --- Helpers for the operations ----------------------------------------------------

	private static function text( array $data, $key, $max = 300 ) {
		return isset( $data[ $key ] ) ? substr( sanitize_text_field( (string) $data[ $key ] ), 0, $max ) : '';
	}

	/**
	 * The post a URL of this site points to; 0 for a homepage that lists the latest posts.
	 *
	 * @return int|WP_Error
	 */
	public static function post_for_url( $url ) {
		$url = (string) $url;
		if ( '' === $url ) {
			return self::error( 'mentazia_url', __( 'A page address is needed.', 'mentazia-geo' ) );
		}
		if ( untrailingslashit( $url ) === untrailingslashit( home_url( '/' ) ) ) {
			return 'page' === get_option( 'show_on_front' ) ? (int) get_option( 'page_on_front' ) : 0;
		}
		$id = (int) url_to_postid( $url );
		return $id > 0 ? $id : self::error( 'mentazia_not_found', __( 'No page of this site has this address.', 'mentazia-geo' ) );
	}

	/**
	 * Text that cannot end a <script> block or a JS string, however an SEO plugin
	 * encodes its graph: "<" and ">" become their full-width forms, line and
	 * paragraph separators become spaces.
	 *
	 * @param string $text Any text.
	 */
	public static function inert_text( $text ) {
		return str_replace( array( '<', '>', "\u{2028}", "\u{2029}" ), array( "\u{FF1C}", "\u{FF1E}", ' ', ' ' ), (string) $text );
	}

	/**
	 * The same JSON value with every key and every text made inert.
	 *
	 * @param mixed $value Decoded JSON.
	 */
	public static function inert( $value ) {
		if ( is_string( $value ) ) {
			return self::inert_text( $value );
		}
		if ( ! is_array( $value ) ) {
			return $value;
		}
		$clean = array();
		foreach ( $value as $key => $item ) {
			$clean[ is_string( $key ) ? self::inert_text( $key ) : $key ] = self::inert( $item );
		}
		return $clean;
	}

	/**
	 * A JSON-LD object worth printing, or null: it has a type and stays small.
	 *
	 * @param mixed $json Decoded JSON.
	 */
	public static function clean_jsonld( $json ) {
		if ( ! is_array( $json ) ) {
			return null;
		}
		$nodes = isset( $json['@graph'] ) && is_array( $json['@graph'] ) ? $json['@graph'] : array( $json );
		foreach ( $nodes as $node ) {
			if ( ! is_array( $node ) || empty( $node['@type'] ) ) {
				return null;
			}
		}
		$encoded = wp_json_encode( $json );
		return false !== $encoded && strlen( $encoded ) <= self::MAX_JSONLD ? self::inert( $json ) : null;
	}

	public static function types_of( array $json ) {
		$nodes = isset( $json['@graph'] ) && is_array( $json['@graph'] ) ? $json['@graph'] : array( $json );
		$types = array();
		foreach ( $nodes as $node ) {
			foreach ( (array) ( isset( $node['@type'] ) ? $node['@type'] : array() ) as $type ) {
				$types[] = (string) $type;
			}
		}
		return array_values( array_unique( $types ) );
	}

	private static function post_meta_map( $post_id, $key ) {
		$map = get_post_meta( $post_id, $key, true );
		return is_array( $map ) ? $map : array();
	}

	private static function option_map( $name ) {
		$map = get_option( $name, array() );
		return is_array( $map ) ? $map : array();
	}

	private static function line( $label, $before, $after ) {
		return array(
			'label'  => $label,
			'before' => null === $before || '' === $before ? null : (string) $before,
			'after'  => null === $after || '' === $after ? null : (string) $after,
		);
	}

	private static function pretty( array $json ) {
		return (string) wp_json_encode( $json, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE );
	}

	// --- Operations ------------------------------------------------------------------------

	public static function op_local_business( $id, array $data, $mode, $dry ) {
		return self::op_jsonld( $id, array_merge( $data, array( 'scope' => 'site' ) ), $mode, $dry );
	}

	public static function op_jsonld( $id, array $data, $mode, $dry ) {
		$json = self::clean_jsonld( isset( $data['json'] ) ? $data['json'] : null );
		if ( null === $json ) {
			return self::error( 'mentazia_jsonld', __( 'This structured data is not valid.', 'mentazia-geo' ) );
		}
		$label = 'JSON-LD ' . implode( ', ', self::types_of( $json ) );
		$scope = isset( $data['scope'] ) && 'page' === $data['scope'] ? 'page' : 'site';
		$post  = 0;
		if ( 'page' === $scope ) {
			$post = self::post_for_url( isset( $data['url'] ) ? $data['url'] : '' );
			if ( is_wp_error( $post ) ) {
				return $post;
			}
		}
		$skipped = Mentazia_GEO_Apply_Output::handled_by_seo_plugin( $json );
		$before  = Mentazia_GEO_Apply_Output::existing_types( $scope, $post );
		if ( ! $dry ) {
			$entry = array(
				'json'  => $json,
				'front' => 'page' === $scope && 0 === $post,
			);
			if ( 'page' === $scope && $post > 0 ) {
				$map        = self::post_meta_map( $post, self::META_JSONLD );
				$map[ $id ] = $json;
				update_post_meta( $post, self::META_JSONLD, $map );
			} else {
				$map        = self::option_map( self::SITE_JSONLD );
				$map[ $id ] = $entry;
				update_option( self::SITE_JSONLD, $map, false );
			}
		}
		return array(
			'status'  => 'live',
			'target'  => 'page' === $scope ? (string) $data['url'] : '',
			'changes' => array( self::line( $label, $before ? implode( ', ', $before ) : null, self::pretty( $json ) ) ),
			'undo'    => array(
				'post' => 'page' === $scope && $post > 0 ? $post : 0,
			),
			'extra'   => array( 'merged_with' => $skipped ),
		);
	}

	private static function faq_items( array $data ) {
		$items = array();
		foreach ( isset( $data['items'] ) && is_array( $data['items'] ) ? array_slice( $data['items'], 0, self::MAX_FAQ ) : array() as $item ) {
			$question = is_array( $item ) ? self::text( $item, 'question', 300 ) : '';
			$answer   = is_array( $item ) && isset( $item['answer'] ) ? substr( sanitize_textarea_field( (string) $item['answer'] ), 0, 3000 ) : '';
			if ( '' !== $question && '' !== $answer ) {
				$items[] = array(
					'question' => $question,
					'answer'   => $answer,
				);
			}
		}
		return $items;
	}

	public static function op_faq( $id, array $data, $mode, $dry ) {
		$items = self::faq_items( $data );
		$post  = self::post_for_url( isset( $data['url'] ) ? $data['url'] : '' );
		if ( ! $items ) {
			return self::error( 'mentazia_faq', __( 'This FAQ has no valid question.', 'mentazia-geo' ) );
		}
		if ( is_wp_error( $post ) || 0 === $post ) {
			return is_wp_error( $post ) ? $post : self::error( 'mentazia_not_found', __( 'A FAQ needs a page.', 'mentazia-geo' ) );
		}
		$status  = 'publish' === $mode ? 'live' : 'draft';
		$skipped = Mentazia_GEO_Apply_Output::page_has_faq_markup( $post );
		if ( ! $dry ) {
			$map        = self::post_meta_map( $post, self::META_FAQ );
			$map[ $id ] = array(
				'heading' => self::text( $data, 'heading', 200 ),
				'items'   => $items,
				'status'  => $status,
				'jsonld'  => ! $skipped,
			);
			update_post_meta( $post, self::META_FAQ, $map );
		}
		$after = implode( "\n", wp_list_pluck( $items, 'question' ) );
		return array(
			'status'  => $status,
			'target'  => (string) $data['url'],
			'changes' => array( self::line( __( 'FAQ block', 'mentazia-geo' ), null, $after ) ),
			'undo'    => array( 'post' => $post ),
			'extra'   => array( 'jsonld_skipped' => $skipped ),
		);
	}

	public static function op_page( $id, array $data, $mode, $dry ) {
		$title = self::text( $data, 'title', 200 );
		$html  = isset( $data['html'] ) ? wp_kses_post( substr( (string) $data['html'], 0, self::MAX_HTML ) ) : '';
		$type  = isset( $data['post_type'] ) && 'post' === $data['post_type'] ? 'post' : 'page';
		if ( '' === $title || '' === trim( wp_strip_all_tags( $html ) ) ) {
			return self::error( 'mentazia_page', __( 'This page has no title or no content.', 'mentazia-geo' ) );
		}
		$status = 'publish' === $mode ? 'live' : 'draft';
		$lines  = array( self::line( 'publish' === $mode ? __( 'New published page', 'mentazia-geo' ) : __( 'New draft page', 'mentazia-geo' ), null, $title ) );
		if ( $dry ) {
			return array(
				'status'  => $status,
				'changes' => $lines,
				'undo'    => array(),
			);
		}
		$post = wp_insert_post(
			array(
				'post_title'   => $title,
				'post_name'    => sanitize_title( self::text( $data, 'slug', 200 ) ),
				'post_content' => $html,
				'post_status'  => 'publish' === $mode ? 'publish' : 'draft',
				'post_type'    => $type,
			),
			true
		);
		if ( is_wp_error( $post ) || ! $post ) {
			return self::error( 'mentazia_page', __( 'WordPress could not create the page.', 'mentazia-geo' ) );
		}
		$description = self::text( $data, 'meta_description', 320 );
		$seo         = '' !== $description ? Mentazia_GEO_Apply_Output::write_seo( $post, '', $description ) : array();
		$jsonld      = array();
		foreach ( isset( $data['jsonld'] ) && is_array( $data['jsonld'] ) ? $data['jsonld'] : array() as $index => $json ) {
			$json = self::clean_jsonld( $json );
			if ( null !== $json ) {
				$jsonld[ $id . '-' . $index ] = $json;
			}
		}
		if ( $jsonld ) {
			update_post_meta( $post, self::META_JSONLD, $jsonld );
		}
		return array(
			'status'  => $status,
			'target'  => (string) get_permalink( $post ),
			'changes' => $lines,
			'undo'    => array(
				'created' => (int) $post,
				'seo'     => $seo,
			),
			'extra'   => array(
				'link'    => (string) get_permalink( $post ),
				'post_id' => (int) $post,
			),
		);
	}

	public static function op_page_update( $id, array $data, $mode, $dry ) {
		$post = self::post_for_url( isset( $data['url'] ) ? $data['url'] : '' );
		if ( is_wp_error( $post ) ) {
			return $post;
		}
		$append = isset( $data['append_html'] ) ? wp_kses_post( substr( (string) $data['append_html'], 0, self::MAX_HTML ) ) : '';
		if ( '' !== trim( $append ) && 0 === $post ) {
			return self::error( 'mentazia_not_found', __( 'A section can only be added to a page.', 'mentazia-geo' ) );
		}
		$op = self::op_meta( $id, $data, $mode, $dry );
		if ( is_wp_error( $op ) && '' === trim( $append ) ) {
			return $op;
		}
		$op     = is_wp_error( $op ) ? array(
			'changes' => array(),
			'undo'    => array(),
		) : $op;
		$status = 'live';
		if ( '' !== trim( $append ) ) {
			$status          = 'publish' === $mode ? 'live' : 'draft';
			$op['changes'][] = self::line( __( 'Added section', 'mentazia-geo' ), null, wp_strip_all_tags( $append ) );
			if ( ! $dry ) {
				$map        = self::post_meta_map( $post, self::META_APPEND );
				$map[ $id ] = array(
					'html'   => $append,
					'status' => $status,
				);
				update_post_meta( $post, self::META_APPEND, $map );
			}
			$op['undo']['append'] = $post;
		}
		$op['status'] = $status;
		$op['target'] = (string) $data['url'];
		return $op;
	}

	public static function op_meta( $id, array $data, $mode, $dry ) {
		$post = self::post_for_url( isset( $data['url'] ) ? $data['url'] : '' );
		if ( is_wp_error( $post ) ) {
			return $post;
		}
		$title       = self::text( $data, 'title', 200 );
		$description = self::text( $data, 'meta_description', 320 );
		if ( '' === $title && '' === $description ) {
			return self::error( 'mentazia_meta', __( 'Nothing to change: no title and no description.', 'mentazia-geo' ) );
		}
		$current = Mentazia_GEO_Apply_Output::read_seo( $post );
		$lines   = array();
		if ( '' !== $title ) {
			$lines[] = self::line( __( 'Title', 'mentazia-geo' ), $current['title'], $title );
		}
		if ( '' !== $description ) {
			$lines[] = self::line( __( 'Description', 'mentazia-geo' ), $current['description'], $description );
		}
		$backup = $dry ? array() : Mentazia_GEO_Apply_Output::write_seo( $post, $title, $description );
		return array(
			'status'  => 'live',
			'target'  => (string) $data['url'],
			'changes' => $lines,
			'undo'    => array( 'seo' => $backup ),
		);
	}

	public static function op_llms( $id, array $data, $mode, $dry ) {
		$content = isset( $data['content'] ) ? str_replace( array( "\0", "\r\n" ), array( '', "\n" ), (string) $data['content'] ) : '';
		if ( '' === trim( $content ) || strlen( $content ) > self::MAX_LLMS ) {
			return self::error( 'mentazia_llms', __( 'This llms.txt is empty or too large.', 'mentazia-geo' ) );
		}
		$previous = get_option( self::LLMS, null );
		if ( ! $dry ) {
			update_option( self::LLMS, $content, false );
			delete_transient( 'mentazia_geo_llms' );
		}
		$before = is_string( $previous ) ? $previous : Mentazia_GEO_Generator::llms_txt( Mentazia_GEO_Plugin::site_summary() );
		return array(
			'status'  => 'live',
			'target'  => home_url( '/llms.txt' ),
			'changes' => array( self::line( 'llms.txt', $before, $content ) ),
			'undo'    => array(
				'previous' => is_string( $previous ) ? $previous : null,
				'wrote'    => $content,
			),
		);
	}

	public static function op_robots( $id, array $data, $mode, $dry ) {
		$groups = array();
		foreach ( array( 'allow' => 'Allow: /', 'disallow' => 'Disallow: /' ) as $key => $rule ) {
			foreach ( isset( $data[ $key ] ) && is_array( $data[ $key ] ) ? array_slice( $data[ $key ], 0, 40 ) : array() as $agent ) {
				if ( ! preg_match( '/^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$/', (string) $agent ) ) {
					return self::error( 'mentazia_robots', __( 'A crawler name is not valid.', 'mentazia-geo' ) );
				}
				$groups[] = 'User-agent: ' . $agent . "\n" . $rule . "\n";
			}
		}
		if ( ! $groups ) {
			return self::error( 'mentazia_robots', __( 'No robots.txt rule to add.', 'mentazia-geo' ) );
		}
		$text = implode( "\n", $groups );
		if ( ! $dry ) {
			$map        = self::option_map( self::ROBOTS );
			$map[ $id ] = $text;
			update_option( self::ROBOTS, $map, false );
		}
		return array(
			'status'  => 'live',
			'target'  => home_url( '/robots.txt' ),
			'changes' => array( self::line( 'robots.txt', null, $text ) ),
			'undo'    => array(),
		);
	}

	/**
	 * A path on this site for a redirect, or null: "/old-page", or a URL on this host.
	 *
	 * @param string $value Path or URL.
	 */
	public static function site_path( $value ) {
		$value = trim( (string) $value );
		if ( preg_match( '#^https?://#i', $value ) ) {
			if ( strtolower( (string) wp_parse_url( $value, PHP_URL_HOST ) ) !== strtolower( (string) wp_parse_url( home_url( '/' ), PHP_URL_HOST ) ) ) {
				return null;
			}
			$query = (string) wp_parse_url( $value, PHP_URL_QUERY );
			$value = (string) wp_parse_url( $value, PHP_URL_PATH ) . ( '' !== $query ? '?' . $query : '' );
		}
		return preg_match( '#^/(?!/)[^\s<>"\\\\]{0,499}$#', $value ) ? $value : null;
	}

	public static function op_redirect( $id, array $data, $mode, $dry ) {
		$from   = self::site_path( isset( $data['from'] ) ? $data['from'] : '' );
		$to     = self::site_path( isset( $data['to'] ) ? $data['to'] : '' );
		$status = isset( $data['status'] ) && 302 === (int) $data['status'] ? 302 : 301;
		if ( null === $from || null === $to || '/' === $from || untrailingslashit( $from ) === untrailingslashit( $to ) ) {
			return self::error( 'mentazia_redirect', __( 'Redirects must go from one page of this site to another.', 'mentazia-geo' ) );
		}
		$map = self::option_map( self::REDIRECTS );
		if ( ! isset( $map[ $id ] ) && count( $map ) >= self::MAX_REDIRECTS ) {
			return self::error( 'mentazia_full', __( 'Too many redirects from Mentazia on this site.', 'mentazia-geo' ) );
		}
		if ( ! $dry ) {
			$map[ $id ] = array(
				'from'   => $from,
				'to'     => $to,
				'status' => $status,
			);
			update_option( self::REDIRECTS, $map, false );
		}
		return array(
			'status'  => 'live',
			'target'  => home_url( $from ),
			'changes' => array( self::line( $status . ' ' . $from, null, $to ) ),
			'undo'    => array(),
		);
	}

	public static function op_feed( $id, array $data, $mode, $dry ) {
		if ( ! self::woocommerce() ) {
			return self::error( 'mentazia_no_woocommerce', __( 'WooCommerce is not active on this site.', 'mentazia-geo' ) );
		}
		$format   = isset( $data['format'] ) && in_array( $data['format'], array( 'openai', 'google-merchant', 'json' ), true ) ? $data['format'] : 'json';
		$previous = get_option( self::FEED, null );
		if ( ! $dry ) {
			update_option( self::FEED, array( 'format' => $format ), false );
			delete_transient( 'mentazia_geo_feed' );
		}
		$url = Mentazia_GEO_Apply_Output::feed_url( $format );
		return array(
			'status'  => 'live',
			'target'  => $url,
			'changes' => array( self::line( __( 'Product feed', 'mentazia-geo' ), is_array( $previous ) ? (string) $previous['format'] : null, $format . ' — ' . $url ) ),
			'undo'    => array(
				'previous' => is_array( $previous ) ? $previous : null,
				'wrote'    => array( 'format' => $format ),
			),
			'extra'   => array( 'feed_url' => $url ),
		);
	}
}
