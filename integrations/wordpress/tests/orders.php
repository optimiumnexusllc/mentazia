<?php
/**
 * WooCommerce orders (1.4.0): included by run.php, which provides check() and the WordPress stubs.
 * The queue and the sending are tested with a real SQL table in tests/ai-traffic/test-orders.php.
 */

check( 'plugin version 1.4.0', '1.4.0' === MENTAZIA_GEO_VERSION );
check( 'orders class loaded with the plugin', class_exists( 'Mentazia_GEO_Orders' ) );
check( 'orders off by default', false === Mentazia_GEO_Orders::enabled() );
$mz_orders_saved = Mentazia_GEO_Admin::sanitize( array( 'send_orders' => '1' ) );
check( 'orders option saved from the settings form', true === $mz_orders_saved['send_orders'] );
$mz_orders_off = Mentazia_GEO_Admin::sanitize( array() );
check( 'orders option off when unticked', false === $mz_orders_off['send_orders'] );
check( 'first visit cut to origin and path', array( 'referrer' => 'https://chatgpt.com', 'landing' => '/p' ) === Mentazia_GEO_Orders::first_touch( array( 'sbjs_first_add' => 'ep=https://example.com/p?e=a@b.c|||rf=https://chatgpt.com/x?y=z' ) ) );
$mz_event = Mentazia_GEO_Orders::build_event(
	array(
		'id'       => 7,
		'number'   => '7',
		'created'  => 0,
		'updated'  => 0,
		'total'    => '-3',
		'refunded' => 0,
		'currency' => 'eur',
		'status'   => 'completed',
		'last'     => null,
		'first'    => null,
	)
);
check( 'negative totals never sent', 0.0 === $mz_event['total'] );
check( 'currency upper-cased', 'EUR' === $mz_event['currency'] );
check( 'no empty touches sent', ! isset( $mz_event['last'] ) && ! isset( $mz_event['first'] ) );
