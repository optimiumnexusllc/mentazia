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
	// Changes applied from Mentazia (1.3.0): the plugin stops showing them; titles written into an SEO plugin's fields stay.
	foreach ( array( 'mentazia_geo_apply_secret', 'mentazia_geo_changes', 'mentazia_geo_apply_log', 'mentazia_geo_apply_nonces', 'mentazia_geo_apply_rate', 'mentazia_geo_jsonld', 'mentazia_geo_home_meta', 'mentazia_geo_llms_override', 'mentazia_geo_robots_rules', 'mentazia_geo_redirects', 'mentazia_geo_feed' ) as $mentazia_geo_option ) {
		delete_option( $mentazia_geo_option );
	}
	foreach ( array( '_mentazia_geo_jsonld', '_mentazia_geo_faq', '_mentazia_geo_append', '_mentazia_geo_title', '_mentazia_geo_description' ) as $mentazia_geo_key ) {
		delete_post_meta_by_key( $mentazia_geo_key );
	}
	delete_transient( 'mentazia_geo_feed' );
	// WooCommerce orders for AI revenue (1.4.0).
	delete_option( 'mentazia_geo_orders_db' );
	delete_option( 'mentazia_geo_orders_last' );
	wp_clear_scheduled_hook( 'mentazia_geo_orders_send' );
	delete_post_meta_by_key( '_mentazia_first_touch' );
	$wpdb->query( "DROP TABLE IF EXISTS {$wpdb->prefix}mentazia_geo_orders" ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- the plugin's own table.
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
