<?php
/**
 * The few WordPress functions the tested classes call, kept in memory.
 *
 * @package Mentazia_GEO
 */

define( 'ABSPATH', __DIR__ . '/' );
define( 'MINUTE_IN_SECONDS', 60 );
define( 'HOUR_IN_SECONDS', 3600 );
define( 'MENTAZIA_GEO_VERSION', 'test' );
define( 'MENTAZIA_GEO_FILE', dirname( __DIR__, 2 ) . '/mentazia-geo/mentazia-geo.php' );
define( 'MENTAZIA_GEO_DIR', dirname( __DIR__, 2 ) . '/mentazia-geo/' );

$GLOBALS['mentazia_tests'] = array();

function mentazia_test( $name, callable $case ) {
	$GLOBALS['mentazia_tests'][ $name ] = $case;
}

function mentazia_reset() {
	$GLOBALS['wp_options']    = array();
	$GLOBALS['wp_posts_sent'] = array();
	$GLOBALS['wp_scheduled']  = array();
	$GLOBALS['wp_http']       = function () {
		return array( 'response' => array( 'code' => 202 ) );
	};
}

function assert_same( $expected, $actual, $message = '' ) {
	if ( $expected !== $actual ) {
		throw new Exception( trim( $message . ' expected ' . var_export( $expected, true ) . ', got ' . var_export( $actual, true ) ) );
	}
}

function add_action() {}
function add_filter() {}
function apply_filters( $hook, $value ) {
	return $value;
}
function __( $text ) {
	return $text;
}
function get_option( $name, $fallback = false ) {
	return array_key_exists( $name, $GLOBALS['wp_options'] ) ? $GLOBALS['wp_options'][ $name ] : $fallback;
}
function update_option( $name, $value ) {
	$GLOBALS['wp_options'][ $name ] = $value;
	return true;
}
function delete_option( $name ) {
	unset( $GLOBALS['wp_options'][ $name ] );
	return true;
}
function wp_parse_url( $url, $component = -1 ) {
	return parse_url( $url, $component );
}
function wp_generate_uuid4() {
	return bin2hex( random_bytes( 16 ) );
}
function wp_json_encode( $value ) {
	return json_encode( $value );
}
function sanitize_text_field( $value ) {
	return trim( strip_tags( (string) $value ) );
}
function add_settings_error( $setting, $code, $message ) {
	$GLOBALS['wp_settings_errors'][] = $code;
}
function wp_next_scheduled( $hook ) {
	return isset( $GLOBALS['wp_scheduled'][ $hook ] ) ? $GLOBALS['wp_scheduled'][ $hook ] : false;
}
function wp_schedule_event( $time, $recurrence, $hook ) {
	$GLOBALS['wp_scheduled'][ $hook ] = $time;
}
function wp_schedule_single_event( $time, $hook ) {
	$GLOBALS['wp_scheduled'][ $hook ] = $time;
}
function wp_clear_scheduled_hook( $hook ) {
	unset( $GLOBALS['wp_scheduled'][ $hook ] );
}
function wp_remote_post( $url, $args ) {
	$GLOBALS['wp_posts_sent'][] = array(
		'url'  => $url,
		'args' => $args,
	);
	return ( $GLOBALS['wp_http'] )( $url, $args );
}
function is_wp_error( $value ) {
	return $value instanceof WP_Error;
}
function wp_remote_retrieve_response_code( $response ) {
	return $response['response']['code'];
}

class WP_Error {
	public function __construct( $code = '', $message = '' ) {
		$this->code    = $code;
		$this->message = $message;
	}
}

require MENTAZIA_GEO_DIR . 'includes/class-remote.php';
require MENTAZIA_GEO_DIR . 'includes/class-plugin.php';
require MENTAZIA_GEO_DIR . 'includes/class-ai-traffic.php';

mentazia_reset();
