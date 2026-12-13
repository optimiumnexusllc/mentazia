<?php
/**
 * Removes everything the plugin stored, including the API key.
 *
 * @package Mentazia_GEO
 */

if ( ! defined( 'WP_UNINSTALL_PLUGIN' ) ) {
	exit;
}

delete_option( 'mentazia_geo_settings' );
delete_option( 'mentazia_geo_snapshot' );
delete_option( 'mentazia_geo_last_error' );
delete_option( 'mentazia_geo_indexnow_key' );
delete_option( 'mentazia_geo_indexnow_last' );
delete_transient( 'mentazia_geo_llms' );
wp_clear_scheduled_hook( 'mentazia_geo_sync' );
delete_option( 'mentazia_geo_ai_queue' );
delete_option( 'mentazia_geo_ai_last' );
wp_clear_scheduled_hook( 'mentazia_geo_ai_send' );
