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

// Markdown for AI and the AI traffic queue table (1.2.0), on every site of a network.
$mentazia_geo_markdown_cleanup = function () {
	global $wpdb;
	delete_option( 'mentazia_geo_markdown' );
	delete_option( 'mentazia_geo_markdown_measure' );
	delete_transient( 'mentazia_geo_llms_full' );
	delete_option( 'mentazia_geo_ai_queue' );
	delete_option( 'mentazia_geo_ai_last' );
	delete_option( 'mentazia_geo_ai_db' );
	wp_clear_scheduled_hook( 'mentazia_geo_ai_send' );
	$wpdb->query( "DROP TABLE IF EXISTS {$wpdb->prefix}mentazia_geo_ai_events" ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- the plugin's own table.
};
if ( is_multisite() ) {
	foreach ( get_sites( array( 'fields' => 'ids' ) ) as $mentazia_geo_site ) {
		switch_to_blog( $mentazia_geo_site );
		$mentazia_geo_markdown_cleanup();
		restore_current_blog();
	}
} else {
	$mentazia_geo_markdown_cleanup();
}
