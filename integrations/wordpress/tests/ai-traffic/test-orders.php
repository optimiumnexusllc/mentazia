<?php
/**
 * WooCommerce orders for AI revenue: what is sent, what never leaves the site.
 *
 * @package Mentazia_GEO
 */

/** The few WC_Order methods the plugin reads, with customer data it must never send. */
class Mz_Fake_Date {
	private $time;
	public function __construct( $time ) {
		$this->time = $time;
	}
	public function getTimestamp() {
		return $this->time;
	}
}

class Mz_Fake_Order {
	public $meta  = array();
	public $saved = 0;
	public $data  = array(
		'id'       => 512,
		'number'   => 'CMD-512',
		'total'    => '45000.00',
		'refunded' => 5000,
		'currency' => 'XOF',
		'status'   => 'processing',
		'type'     => 'shop_order',
		'email'    => 'awa@example.com',
		'name'     => 'Awa Diallo',
		'address'  => '12 rue des Jardins, Dakar',
		'ip'       => '198.51.100.23',
	);
	public function get_id() {
		return $this->data['id'];
	}
	public function get_order_number() {
		return $this->data['number'];
	}
	public function get_total() {
		return $this->data['total'];
	}
	public function get_total_refunded() {
		return $this->data['refunded'];
	}
	public function get_currency() {
		return $this->data['currency'];
	}
	public function get_status() {
		return $this->data['status'];
	}
	public function get_type() {
		return $this->data['type'];
	}
	public function get_date_created() {
		return new Mz_Fake_Date( 1764590400 );
	}
	public function get_date_modified() {
		return new Mz_Fake_Date( 1764594000 );
	}
	public function get_billing_email() {
		return $this->data['email'];
	}
	public function get_meta( $key ) {
		return isset( $this->meta[ $key ] ) ? $this->meta[ $key ] : '';
	}
	public function update_meta_data( $key, $value ) {
		$this->meta[ $key ] = $value;
	}
	public function save_meta_data() {
		++$this->saved;
	}
}

function mz_orders_enable() {
	update_option(
		Mentazia_GEO_Plugin::OPTION,
		array(
			'ai_traffic'  => false,
			'send_orders' => true,
			'collect_key' => MZ_KEY,
		)
	);
	Mentazia_GEO_Orders::install();
}

function mz_attributed_order() {
	$order       = new Mz_Fake_Order();
	$order->meta = array(
		'_wc_order_attribution_referrer'      => 'https://chatgpt.com/c/abc?q=private',
		'_wc_order_attribution_utm_source'    => '(none)',
		'_wc_order_attribution_session_entry' => 'https://boutique.example/produits/sac?email=awa@example.com',
	);
	return $order;
}

mentazia_test(
	'reads WooCommerce sourcebuster cookies, plain or base64',
	function () {
		$plain = 'typ=utm|||src=perplexity|||mdm=referral|||cmp=(none)';
		assert_same( 'perplexity', Mentazia_GEO_Orders::parse_sbjs( $plain )['src'] );
		assert_same( 'utm', Mentazia_GEO_Orders::parse_sbjs( base64_encode( $plain ) )['typ'] );
		assert_same( array(), Mentazia_GEO_Orders::parse_sbjs( '%%%' ) );
	}
);

mentazia_test(
	'keeps the first visit of the session as origin, utm_source and path only',
	function () {
		$first = Mentazia_GEO_Orders::first_touch(
			array(
				'sbjs_first'     => 'typ=referral|||src=chatgpt.com|||mdm=referral',
				'sbjs_first_add' => 'fd=2026-12-01 10:00:00|||ep=https://boutique.example/blog/guide?token=secret|||rf=https://chatgpt.com/c/123?share=x',
			)
		);
		assert_same(
			array(
				'referrer' => 'https://chatgpt.com',
				'landing'  => '/blog/guide',
			),
			$first
		);
		$utm = Mentazia_GEO_Orders::first_touch( array( 'sbjs_first' => 'typ=utm|||src=gemini' ) );
		assert_same( 'gemini', $utm['utm'] );
		assert_same( null, Mentazia_GEO_Orders::first_touch( array() ) );
	}
);

mentazia_test(
	'builds the event from the order without any customer data',
	function () {
		$order               = mz_attributed_order();
		$order->meta[ Mentazia_GEO_Orders::FIRST_META ] = array( 'referrer' => 'https://www.perplexity.ai' );
		$event               = Mentazia_GEO_Orders::build_event( Mentazia_GEO_Orders::order_data( $order ) );
		assert_same( '512', $event['id'] );
		assert_same( 'CMD-512', $event['number'] );
		assert_same( 45000.0, $event['total'] );
		assert_same( 5000.0, $event['refunded'] );
		assert_same( 'XOF', $event['currency'] );
		assert_same( 'processing', $event['status'] );
		assert_same( '2025-12-01T12:00:00+00:00', $event['created'] );
		assert_same(
			array(
				'referrer' => 'https://chatgpt.com',
				'landing'  => '/produits/sac',
			),
			$event['last']
		);
		assert_same( array( 'referrer' => 'https://www.perplexity.ai' ), $event['first'] );
		$json = json_encode( $event );
		foreach ( array( 'awa@example.com', 'Awa', 'Dakar', '198.51.100.23', 'private', 'email=' ) as $secret ) {
			assert_same( false, strpos( $json, $secret ), $secret );
		}
	}
);

mentazia_test(
	'stores the first visit on the order at checkout and queues it',
	function () {
		mz_orders_enable();
		$_COOKIE = array( 'sbjs_first_add' => 'ep=https://boutique.example/|||rf=https://gemini.google.com/' );
		$order   = mz_attributed_order();
		Mentazia_GEO_Orders::on_checkout( $order );
		$_COOKIE = array();
		assert_same( array( 'referrer' => 'https://gemini.google.com', 'landing' => '/' ), $order->meta[ Mentazia_GEO_Orders::FIRST_META ] );
		assert_same( 1, $order->saved );
		$row = $GLOBALS['wpdb']->get_results( 'SELECT payload FROM wp_mentazia_geo_orders', ARRAY_A );
		assert_same( 1, count( $row ) );
		assert_same( 'https://gemini.google.com', json_decode( $row[0]['payload'], true )['first']['referrer'] );
	}
);

mentazia_test(
	'keeps one row per order, its latest state, and sends it with the collection key',
	function () {
		mz_orders_enable();
		$order = mz_attributed_order();
		$GLOBALS['wc_orders'][512] = $order;
		Mentazia_GEO_Orders::on_status( 512, 'pending', 'processing', $order );
		$order->data['status'] = 'refunded';
		Mentazia_GEO_Orders::on_refund( 512 );
		assert_same( '1', (string) $GLOBALS['wpdb']->get_var( 'SELECT COUNT(*) FROM wp_mentazia_geo_orders' ) );
		assert_same( 202, Mentazia_GEO_Orders::send_queue() );
		$sent = $GLOBALS['wp_posts_sent'][0];
		assert_same( true, '/api/collect/v1/orders' === substr( $sent['url'], -strlen( '/api/collect/v1/orders' ) ) );
		assert_same( 'Bearer ' . MZ_KEY, $sent['args']['headers']['Authorization'] );
		$body = json_decode( $sent['args']['body'], true );
		assert_same( 'refunded', $body['orders'][0]['status'] );
		assert_same( '0', (string) $GLOBALS['wpdb']->get_var( 'SELECT COUNT(*) FROM wp_mentazia_geo_orders' ) );
	}
);

mentazia_test(
	'keeps the queue when Mentazia does not answer, and skips refunds as orders',
	function () {
		mz_orders_enable();
		$GLOBALS['wp_http'] = function () {
			return new WP_Error( 'http_request_failed', 'timeout' );
		};
		Mentazia_GEO_Orders::enqueue( Mentazia_GEO_Orders::build_event( Mentazia_GEO_Orders::order_data( mz_attributed_order() ) ) );
		assert_same( 0, Mentazia_GEO_Orders::send_queue() );
		assert_same( '1', (string) $GLOBALS['wpdb']->get_var( 'SELECT COUNT(*) FROM wp_mentazia_geo_orders' ) );
		$refund               = mz_attributed_order();
		$refund->data['type'] = 'shop_order_refund';
		$refund->data['id']   = 900;
		Mentazia_GEO_Orders::on_status( 900, 'a', 'b', $refund );
		assert_same( '1', (string) $GLOBALS['wpdb']->get_var( 'SELECT COUNT(*) FROM wp_mentazia_geo_orders' ) );
	}
);

mentazia_test(
	'sends nothing without the option or a valid key',
	function () {
		update_option( Mentazia_GEO_Plugin::OPTION, array( 'send_orders' => true, 'collect_key' => 'mzk_short' ) );
		assert_same( false, Mentazia_GEO_Orders::enabled() );
		update_option( Mentazia_GEO_Plugin::OPTION, array( 'send_orders' => false, 'collect_key' => MZ_KEY ) );
		assert_same( false, Mentazia_GEO_Orders::enabled() );
		mz_orders_enable();
		assert_same( true, Mentazia_GEO_Orders::enabled() );
	}
);
