<?php
/**
 * WooCommerce orders for Mentazia's "AI revenue": each order and each change of
 * status or refund is queued, then sent from WP-Cron with the collection key.
 * Only the amount, currency, dates, status, the order's id and number, and
 * where its visits came from (the referrer's origin, utm_source and the landing
 * path, never a query string) leave the site: no name, e-mail, address,
 * phone, IP or basket content.
 *
 * Where the visits came from: the last visit from WooCommerce's own order
 * attribution (stored on the order), the first visit of the session from its
 * sbjs_first cookies, read once at checkout and kept on the order
 * (`_mentazia_first_touch`), on the site's server.
 *
 * @package Mentazia_GEO
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Mentazia_GEO_Orders {

	const TABLE      = 'mentazia_geo_orders';
	const DB_OPTION  = 'mentazia_geo_orders_db';
	const DB_VERSION = '1';
	const LAST       = 'mentazia_geo_orders_last';
	const CRON       = 'mentazia_geo_orders_send';
	const FIRST_META = '_mentazia_first_touch';
	const PATH       = '/api/collect/v1/orders';
	const BATCH      = 200;
	const MAX_QUEUE  = 2000;

	public static function register() {
		add_action( self::CRON, array( __CLASS__, 'send_queue' ) );
		if ( ! self::enabled() ) {
			return;
		}
		self::maybe_install();
		add_action( 'woocommerce_checkout_order_created', array( __CLASS__, 'on_checkout' ) );
		add_action( 'woocommerce_store_api_checkout_order_processed', array( __CLASS__, 'on_checkout' ) );
		add_action( 'woocommerce_order_status_changed', array( __CLASS__, 'on_status' ), 20, 4 );
		add_action( 'woocommerce_order_refunded', array( __CLASS__, 'on_refund' ), 20, 2 );
		add_action( 'init', array( __CLASS__, 'schedule' ) );
	}

	public static function enabled() {
		$settings = Mentazia_GEO_Plugin::settings();
		return ! empty( $settings['send_orders'] ) && Mentazia_GEO_AI_Traffic::valid_key( isset( $settings['collect_key'] ) ? $settings['collect_key'] : '' );
	}

	public static function schedule() {
		if ( ! wp_next_scheduled( self::CRON ) ) {
			wp_schedule_event( time() + MINUTE_IN_SECONDS, 'hourly', self::CRON );
		}
	}

	public static function unschedule() {
		wp_clear_scheduled_hook( self::CRON );
	}

	public static function table() {
		global $wpdb;
		return $wpdb->prefix . self::TABLE;
	}

	public static function install() {
		global $wpdb;
		if ( ! function_exists( 'dbDelta' ) ) {
			require_once ABSPATH . 'wp-admin/includes/upgrade.php';
		}
		$table = self::table();
		dbDelta(
			"CREATE TABLE {$table} (
				id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
				order_key varchar(64) NOT NULL,
				created_at int(10) unsigned NOT NULL,
				payload text NOT NULL,
				PRIMARY KEY  (id),
				UNIQUE KEY order_key (order_key)
			) {$wpdb->get_charset_collate()};"
		);
		update_option( self::DB_OPTION, self::DB_VERSION );
	}

	public static function maybe_install() {
		if ( self::DB_VERSION !== get_option( self::DB_OPTION ) ) {
			self::install();
		}
	}

	/**
	 * A sourcebuster cookie ("typ=referral|||src=chatgpt.com|||…"), plain or
	 * base64 as WooCommerce may write it, as key => value.
	 *
	 * @param string $value The cookie.
	 * @return array
	 */
	public static function parse_sbjs( $value ) {
		$value = (string) $value;
		if ( '' !== $value && false === strpos( $value, '|||' ) ) {
			$decoded = base64_decode( $value, true ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode -- WooCommerce's own encoding of its cookie.
			$value   = false === $decoded ? '' : $decoded;
		}
		$fields = array();
		foreach ( explode( '|||', $value ) as $pair ) {
			$parts = explode( '=', $pair, 2 );
			if ( 2 === count( $parts ) && '' !== $parts[0] ) {
				$fields[ $parts[0] ] = $parts[1];
			}
		}
		return $fields;
	}

	/** "https://chatgpt.com" from a full address; '' when there is no host. */
	public static function origin( $url ) {
		$scheme = wp_parse_url( (string) $url, PHP_URL_SCHEME );
		$host   = wp_parse_url( (string) $url, PHP_URL_HOST );
		return $scheme && $host ? strtolower( $scheme . '://' . $host ) : '';
	}

	/** The path of an address, without query or fragment, so nothing a form put there leaves the site. */
	public static function path( $url ) {
		$path = (string) wp_parse_url( (string) $url, PHP_URL_PATH );
		return '' === $path ? '' : substr( $path, 0, 1000 );
	}

	/** The utm_source of an address, if any. */
	public static function utm_source( $url ) {
		$query = (string) wp_parse_url( (string) $url, PHP_URL_QUERY );
		if ( '' === $query ) {
			return '';
		}
		parse_str( $query, $params );
		return isset( $params['utm_source'] ) && is_string( $params['utm_source'] ) ? substr( $params['utm_source'], 0, 100 ) : '';
	}

	/**
	 * A visit as Mentazia receives it: referrer origin, utm_source, landing path.
	 *
	 * @return array|null Null when nothing is known.
	 */
	private static function touch( $referrer, $utm, $landing ) {
		$touch = array_filter(
			array(
				'referrer' => self::origin( $referrer ),
				'utm'      => '' !== (string) $utm && '(none)' !== $utm ? substr( (string) $utm, 0, 100 ) : self::utm_source( $landing ),
				'landing'  => self::path( $landing ),
			),
			'strlen'
		);
		return $touch ? $touch : null;
	}

	/**
	 * The first visit of the session, from WooCommerce's sbjs_first and sbjs_first_add cookies.
	 *
	 * @param array $cookies $_COOKIE.
	 * @return array|null
	 */
	public static function first_touch( array $cookies ) {
		$first = self::parse_sbjs( isset( $cookies['sbjs_first'] ) ? $cookies['sbjs_first'] : '' );
		$add   = self::parse_sbjs( isset( $cookies['sbjs_first_add'] ) ? $cookies['sbjs_first_add'] : '' );
		$utm   = isset( $first['typ'], $first['src'] ) && 'utm' === $first['typ'] ? $first['src'] : '';
		return self::touch( isset( $add['rf'] ) ? $add['rf'] : '', $utm, isset( $add['ep'] ) ? $add['ep'] : '' );
	}

	/**
	 * The last visit, from the order attribution WooCommerce stored on the order.
	 *
	 * @param callable $meta Reads one meta value of the order.
	 * @return array|null
	 */
	public static function last_touch( callable $meta ) {
		return self::touch(
			(string) $meta( '_wc_order_attribution_referrer' ),
			(string) $meta( '_wc_order_attribution_utm_source' ),
			(string) $meta( '_wc_order_attribution_session_entry' )
		);
	}

	/**
	 * The event for one order. Pure: `$order` is a plain array (see order_data()).
	 *
	 * @param array $order id, number, created, updated (Unix times), total, refunded, currency, status, last, first.
	 * @return array
	 */
	public static function build_event( array $order ) {
		$event = array(
			'id'       => (string) $order['id'],
			'number'   => (string) $order['number'],
			'created'  => gmdate( 'c', (int) $order['created'] ),
			'updated'  => gmdate( 'c', (int) $order['updated'] ),
			'total'    => round( max( 0, (float) $order['total'] ), 2 ),
			'refunded' => round( max( 0, (float) $order['refunded'] ), 2 ),
			'currency' => strtoupper( substr( (string) $order['currency'], 0, 3 ) ),
			'status'   => substr( (string) $order['status'], 0, 40 ),
		);
		foreach ( array( 'last', 'first' ) as $key ) {
			if ( ! empty( $order[ $key ] ) && is_array( $order[ $key ] ) ) {
				$event[ $key ] = $order[ $key ];
			}
		}
		return $event;
	}

	/**
	 * What build_event() needs, read from a WC_Order.
	 *
	 * @param object $order A WC_Order.
	 * @return array
	 */
	public static function order_data( $order ) {
		$created = $order->get_date_created();
		$updated = $order->get_date_modified();
		$first   = $order->get_meta( self::FIRST_META );
		return array(
			'id'       => $order->get_id(),
			'number'   => $order->get_order_number(),
			'created'  => $created ? $created->getTimestamp() : time(),
			'updated'  => $updated ? $updated->getTimestamp() : time(),
			'total'    => $order->get_total(),
			'refunded' => $order->get_total_refunded(),
			'currency' => $order->get_currency(),
			'status'   => $order->get_status(),
			'last'     => self::last_touch(
				function ( $key ) use ( $order ) {
					return $order->get_meta( $key );
				}
			),
			'first'    => is_array( $first ) ? $first : null,
		);
	}

	/**
	 * Queues the order's current state; a newer state of the same order replaces the one waiting.
	 *
	 * @param array $event The event.
	 * @param int   $now   Unix time.
	 */
	public static function enqueue( array $event, $now = null ) {
		global $wpdb;
		$table = self::table();
		$key   = hash( 'sha256', $event['id'] );
		$wpdb->query( $wpdb->prepare( "DELETE FROM {$table} WHERE order_key = %s", $key ) ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- own table.
		$wpdb->insert( // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery -- the plugin's own queue table.
			$table,
			array(
				'order_key'  => $key,
				'created_at' => null === $now ? time() : (int) $now,
				'payload'    => wp_json_encode( $event ),
			),
			array( '%s', '%d', '%s' )
		);
		$size = (int) $wpdb->get_var( "SELECT COUNT(*) FROM {$table}" ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- own table, no input.
		if ( $size > self::MAX_QUEUE ) {
			$cut = (int) $wpdb->get_var( $wpdb->prepare( "SELECT id FROM {$table} ORDER BY id DESC LIMIT 1 OFFSET %d", self::MAX_QUEUE ) ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- own table.
			$wpdb->query( $wpdb->prepare( "DELETE FROM {$table} WHERE id <= %d", $cut ) ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- own table.
		}
		// WordPress ignores a duplicate within ten minutes, so a burst of orders asks only once.
		wp_schedule_single_event( time() + MINUTE_IN_SECONDS, self::CRON );
	}

	private static function queue_order( $order ) {
		if ( is_object( $order ) && method_exists( $order, 'get_id' ) && 'shop_order_refund' !== $order->get_type() ) {
			self::enqueue( self::build_event( self::order_data( $order ) ) );
		}
	}

	/** At checkout: keeps where the session's first visit came from on the order, then queues it. */
	public static function on_checkout( $order ) {
		if ( ! is_object( $order ) || ! method_exists( $order, 'update_meta_data' ) ) {
			return;
		}
		$first = self::first_touch( wp_unslash( $_COOKIE ) ); // phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- parsed field by field, and only origins, paths and utm_source are kept.
		if ( null !== $first ) {
			$order->update_meta_data( self::FIRST_META, $first );
			$order->save_meta_data();
		}
		self::queue_order( $order );
	}

	public static function on_status( $order_id, $from, $to, $order = null ) {
		self::queue_order( is_object( $order ) ? $order : wc_get_order( $order_id ) );
	}

	public static function on_refund( $order_id ) {
		self::queue_order( wc_get_order( $order_id ) );
	}

	/**
	 * Sends up to one batch; sent rows leave the queue on success, unless a newer state replaced them meanwhile.
	 *
	 * @return int|null HTTP status, or null when there was nothing to send.
	 */
	public static function send_queue() {
		global $wpdb;
		$settings = Mentazia_GEO_Plugin::settings();
		if ( self::DB_VERSION !== get_option( self::DB_OPTION ) || ! Mentazia_GEO_AI_Traffic::valid_key( isset( $settings['collect_key'] ) ? $settings['collect_key'] : '' ) ) {
			return null;
		}
		$table = self::table();
		$rows  = $wpdb->get_results( $wpdb->prepare( "SELECT id, payload FROM {$table} ORDER BY id ASC LIMIT %d", self::BATCH ), ARRAY_A ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- own table.
		if ( ! $rows ) {
			return null;
		}
		$ids    = array();
		$orders = array();
		foreach ( $rows as $row ) {
			$ids[] = (int) $row['id'];
			$event = json_decode( (string) $row['payload'], true );
			if ( is_array( $event ) ) {
				$orders[] = $event;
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
				'body'    => wp_json_encode( array( 'orders' => $orders ) ),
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
				'count'  => count( $orders ),
				'status' => $status,
			),
			false
		);
		return $status;
	}

	public static function sanitize( array $input, array $clean ) {
		$clean['send_orders'] = ! empty( $input['send_orders'] );
		if ( ! $clean['send_orders'] || '' === $clean['collect_key'] ) {
			self::unschedule();
		}
		return $clean;
	}

	/** The orders row of the "AI traffic" settings section. */
	public static function render_settings( array $settings, $name ) {
		$last = get_option( self::LAST );
		?>
		<tr><th scope="row"><?php esc_html_e( 'WooCommerce orders', 'mentazia-geo' ); ?></th><td>
			<label><input type="checkbox" name="<?php echo esc_attr( $name ); ?>[send_orders]" value="1" <?php checked( ! empty( $settings['send_orders'] ) ); ?> <?php disabled( ! class_exists( 'WooCommerce' ) ); ?>> <?php esc_html_e( 'Send WooCommerce orders to Mentazia', 'mentazia-geo' ); ?></label>
			<p class="description"><?php esc_html_e( 'Amount, currency, status and the AI assistant the visit came from, to measure the revenue AI brings. No name, e-mail or address.', 'mentazia-geo' ); ?></p>
			<?php if ( is_array( $last ) ) : ?>
				<p class="description">
					<?php
					/* translators: 1: number of orders, 2: date, 3: HTTP status. */
					printf( esc_html__( 'Last send: %1$s order(s), %2$s (status %3$s)', 'mentazia-geo' ), esc_html( (string) $last['count'] ), esc_html( wp_date( get_option( 'date_format' ) . ' ' . get_option( 'time_format' ), (int) $last['at'] ) ), esc_html( (string) $last['status'] ) );
					?>
				</p>
			<?php endif; ?>
		</td></tr>
		<?php
	}
}
