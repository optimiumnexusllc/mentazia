<?php
/**
 * What the changes applied from Mentazia look like to visitors: JSON-LD in the
 * head (merged into Yoast's or Rank Math's graph when one of them prints
 * structured data, so a page never carries two competing blocks), FAQ blocks
 * and added sections after the content, titles and descriptions, redirects and
 * the product feed. Nothing here runs while the site admin has changes from
 * Mentazia turned off; drafts are shown to editors only.
 *
 * @package Mentazia_GEO
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Mentazia_GEO_Apply_Output {

	const FEED_LIMIT = 500;

	public static function register() {
		add_action( 'wp_head', array( __CLASS__, 'print_description' ), 2 );
		add_action( 'wp_head', array( __CLASS__, 'print_jsonld' ), 6 );
		add_filter( 'pre_get_document_title', array( __CLASS__, 'document_title' ), 20 );
		add_filter( 'the_content', array( __CLASS__, 'content' ), 20 );
		add_filter( 'wpseo_schema_graph', array( __CLASS__, 'merge_graph' ), 20 );
		add_filter( 'rank_math/json_ld', array( __CLASS__, 'merge_graph' ), 99 );
		add_filter( 'wpseo_title', array( __CLASS__, 'home_title' ), 20 );
		add_filter( 'wpseo_metadesc', array( __CLASS__, 'home_description' ), 20 );
		add_filter( 'rank_math/frontend/title', array( __CLASS__, 'home_title' ), 20 );
		add_filter( 'rank_math/frontend/description', array( __CLASS__, 'home_description' ), 20 );
		add_action( 'template_redirect', array( __CLASS__, 'redirect' ), 0 );
		add_action( 'init', array( __CLASS__, 'serve_feed' ), 0 );
	}

	// --- Titles and descriptions ------------------------------------------------------

	/** The post meta keys that hold the title and the description, in the SEO plugin's own fields when there is one. */
	public static function seo_keys() {
		$keys = array(
			'yoast'     => array( '_yoast_wpseo_title', '_yoast_wpseo_metadesc' ),
			'rank-math' => array( 'rank_math_title', 'rank_math_description' ),
		);
		$plugin = Mentazia_GEO_Apply::seo_plugin();
		return isset( $keys[ $plugin ] ) ? $keys[ $plugin ] : array( Mentazia_GEO_Apply::META_TITLE, Mentazia_GEO_Apply::META_DESC );
	}

	public static function read_seo( $post ) {
		if ( 0 === (int) $post ) {
			$home = get_option( Mentazia_GEO_Apply::HOME_META, array() );
			return array(
				'title'       => is_array( $home ) && isset( $home['title'] ) ? (string) $home['title'] : '',
				'description' => is_array( $home ) && isset( $home['description'] ) ? (string) $home['description'] : '',
			);
		}
		list( $title_key, $description_key ) = self::seo_keys();
		return array(
			'title'       => (string) get_post_meta( $post, $title_key, true ),
			'description' => (string) get_post_meta( $post, $description_key, true ),
		);
	}

	/** One title or description: a field of the homepage option for post 0, a post meta otherwise; null when unset. */
	private static function seo_slot( $post, $key ) {
		if ( 0 === $post ) {
			$home = get_option( Mentazia_GEO_Apply::HOME_META, array() );
			return is_array( $home ) && isset( $home[ $key ] ) ? (string) $home[ $key ] : null;
		}
		return metadata_exists( 'post', $post, $key ) ? (string) get_post_meta( $post, $key, true ) : null;
	}

	private static function set_seo_slot( $post, $key, $value ) {
		if ( 0 !== $post ) {
			if ( null === $value ) {
				delete_post_meta( $post, $key );
			} else {
				update_post_meta( $post, $key, $value );
			}
			return;
		}
		$home = get_option( Mentazia_GEO_Apply::HOME_META, array() );
		$home = is_array( $home ) ? $home : array();
		if ( null === $value ) {
			unset( $home[ $key ] );
		} else {
			$home[ $key ] = $value;
		}
		if ( $home ) {
			update_option( Mentazia_GEO_Apply::HOME_META, $home, false );
		} else {
			delete_option( Mentazia_GEO_Apply::HOME_META );
		}
	}

	/**
	 * Writes what is not empty and returns what was there before, to restore it,
	 * with what was written, to restore it only while it is still there.
	 *
	 * @return array Backup for restore_seo().
	 */
	public static function write_seo( $post, $title, $description ) {
		$post   = (int) $post;
		$keys   = 0 === $post ? array( 'title', 'description' ) : self::seo_keys();
		$backup = array();
		$wrote  = array();
		foreach ( array_combine( $keys, array( (string) $title, (string) $description ) ) as $key => $value ) {
			if ( '' === $value ) {
				continue;
			}
			$backup[ $key ] = self::seo_slot( $post, $key );
			self::set_seo_slot( $post, $key, $value );
			$wrote[ $key ] = self::seo_slot( $post, $key );
		}
		return array(
			'post'  => $post,
			'keys'  => $backup,
			'wrote' => $wrote,
		);
	}

	/**
	 * Puts back each field the change wrote, unless a later change wrote over it:
	 * that change then inherits the value to put back.
	 *
	 * @param array  $backup From write_seo().
	 * @param string $id     The change being undone.
	 */
	public static function restore_seo( $backup, $id = '' ) {
		if ( ! is_array( $backup ) || ! isset( $backup['post'] ) ) {
			return;
		}
		$post = (int) $backup['post'];
		if ( array_key_exists( 'home', $backup ) ) {
			self::restore_home_backup( $backup['home'] );
			return;
		}
		$wrote = isset( $backup['wrote'] ) && is_array( $backup['wrote'] ) ? $backup['wrote'] : null;
		foreach ( isset( $backup['keys'] ) && is_array( $backup['keys'] ) ? $backup['keys'] : array() as $key => $previous ) {
			$ours = null === $wrote || ( array_key_exists( $key, $wrote ) && self::seo_slot( $post, $key ) === $wrote[ $key ] );
			if ( $ours ) {
				self::set_seo_slot( $post, $key, $previous );
			} else {
				Mentazia_GEO_Apply::hand_down( $id, self::seo_heir( $post, $key, $previous ) );
			}
		}
	}

	private static function seo_heir( $post, $key, $previous ) {
		return function ( $undo ) use ( $post, $key, $previous ) {
			$seo = isset( $undo['seo'] ) && is_array( $undo['seo'] ) ? $undo['seo'] : array();
			if ( ! isset( $seo['post'], $seo['keys'] ) || (int) $seo['post'] !== $post || ! is_array( $seo['keys'] ) || ! array_key_exists( $key, $seo['keys'] ) ) {
				return null;
			}
			$undo['seo']['keys'][ $key ] = $previous;
			return $undo;
		};
	}

	/** Backups written before each field was kept apart held the whole homepage option. */
	private static function restore_home_backup( $home ) {
		if ( is_array( $home ) ) {
			update_option( Mentazia_GEO_Apply::HOME_META, $home, false );
		} else {
			delete_option( Mentazia_GEO_Apply::HOME_META );
		}
	}

	private static function blog_home() {
		return is_front_page() && 'page' !== get_option( 'show_on_front' );
	}

	public static function document_title( $title ) {
		if ( ! Mentazia_GEO_Apply::enabled() || '' !== Mentazia_GEO_Apply::seo_plugin() ) {
			return $title;
		}
		$mine = self::blog_home() ? self::read_seo( 0 )['title'] : ( is_singular() ? (string) get_post_meta( get_queried_object_id(), Mentazia_GEO_Apply::META_TITLE, true ) : '' );
		return '' !== $mine ? esc_html( $mine ) : $title;
	}

	public static function print_description() {
		if ( ! Mentazia_GEO_Apply::enabled() || '' !== Mentazia_GEO_Apply::seo_plugin() ) {
			return;
		}
		$description = self::blog_home() ? self::read_seo( 0 )['description'] : ( is_singular() ? (string) get_post_meta( get_queried_object_id(), Mentazia_GEO_Apply::META_DESC, true ) : '' );
		if ( '' !== $description ) {
			echo '<meta name="description" content="' . esc_attr( $description ) . '">' . "\n";
		}
	}

	/** Yoast and Rank Math keep no per-post fields for a homepage that lists posts, so it goes through their filters. */
	public static function home_title( $title ) {
		$mine = Mentazia_GEO_Apply::enabled() && self::blog_home() ? self::read_seo( 0 )['title'] : '';
		return '' !== $mine ? $mine : $title;
	}

	public static function home_description( $description ) {
		$mine = Mentazia_GEO_Apply::enabled() && self::blog_home() ? self::read_seo( 0 )['description'] : '';
		return '' !== $mine ? $mine : $description;
	}

	// --- Structured data -------------------------------------------------------------

	private static function meta_map( $post, $key ) {
		$map = $post ? get_post_meta( $post, $key, true ) : array();
		return is_array( $map ) ? $map : array();
	}

	private static function current_post() {
		if ( is_singular() ) {
			return (int) get_queried_object_id();
		}
		return is_front_page() && 'page' === get_option( 'show_on_front' ) ? (int) get_option( 'page_on_front' ) : 0;
	}

	public static function faq_jsonld( array $items ) {
		return array(
			'@context'   => 'https://schema.org',
			'@type'      => 'FAQPage',
			'mainEntity' => array_map(
				function ( $item ) {
					return array(
						'@type'          => 'Question',
						'name'           => $item['question'],
						'acceptedAnswer' => array(
							'@type' => 'Answer',
							'text'  => $item['answer'],
						),
					);
				},
				$items
			),
		);
	}

	/** The JSON-LD nodes Mentazia added for the page being shown. */
	public static function current_nodes() {
		if ( ! Mentazia_GEO_Apply::enabled() ) {
			return array();
		}
		$nodes = array();
		foreach ( get_option( Mentazia_GEO_Apply::SITE_JSONLD, array() ) as $entry ) {
			if ( is_array( $entry ) && isset( $entry['json'] ) && ( empty( $entry['front'] ) || is_front_page() ) ) {
				$nodes[] = $entry['json'];
			}
		}
		$post = self::current_post();
		foreach ( self::meta_map( $post, Mentazia_GEO_Apply::META_JSONLD ) as $json ) {
			$nodes[] = $json;
		}
		foreach ( self::meta_map( $post, Mentazia_GEO_Apply::META_FAQ ) as $faq ) {
			if ( 'live' === $faq['status'] && ! empty( $faq['jsonld'] ) ) {
				$nodes[] = self::faq_jsonld( $faq['items'] );
			}
		}
		return $nodes;
	}

	/** Mentazia's Organization replaces the plugin's own, rather than adding a second one. */
	public static function has_site_type( $type ) {
		if ( ! Mentazia_GEO_Apply::enabled() ) {
			return false;
		}
		foreach ( get_option( Mentazia_GEO_Apply::SITE_JSONLD, array() ) as $entry ) {
			if ( is_array( $entry ) && isset( $entry['json'] ) && in_array( $type, Mentazia_GEO_Apply::types_of( $entry['json'] ), true ) ) {
				return true;
			}
		}
		return false;
	}

	public static function existing_types( $scope, $post ) {
		$types = array();
		$jsons = 'page' === $scope && $post ? self::meta_map( $post, Mentazia_GEO_Apply::META_JSONLD ) : wp_list_pluck( get_option( Mentazia_GEO_Apply::SITE_JSONLD, array() ), 'json' );
		foreach ( $jsons as $json ) {
			$types = array_merge( $types, Mentazia_GEO_Apply::types_of( (array) $json ) );
		}
		if ( '' !== Mentazia_GEO_Apply::seo_plugin() ) {
			$types[] = Mentazia_GEO_Apply::seo_plugin();
		}
		return array_values( array_unique( $types ) );
	}

	/** The SEO plugin whose graph receives this data, or '' when the plugin prints it itself. */
	public static function handled_by_seo_plugin( $json ) {
		return Mentazia_GEO_Apply::seo_plugin();
	}

	public static function page_has_faq_markup( $post ) {
		$object  = get_post( $post );
		$content = is_object( $object ) && isset( $object->post_content ) ? (string) $object->post_content : '';
		return false !== strpos( $content, 'wp:yoast/faq-block' ) || false !== strpos( $content, 'wp:rank-math/faq-block' );
	}

	private static function flatten( array $nodes ) {
		$flat = array();
		foreach ( $nodes as $json ) {
			foreach ( isset( $json['@graph'] ) && is_array( $json['@graph'] ) ? $json['@graph'] : array( $json ) as $node ) {
				unset( $node['@context'] );
				$flat[] = $node;
			}
		}
		return $flat;
	}

	/**
	 * Adds our nodes to an SEO plugin's graph: a node of a type the graph already
	 * has fills in only the properties it lacks; any other node is added. Yoast
	 * and Rank Math print the graph without escaping "<", so every text is made
	 * inert here, whatever was stored.
	 *
	 * @param mixed $graph Yoast's list of pieces or Rank Math's map of entities.
	 */
	public static function merge_graph( $graph ) {
		if ( ! is_array( $graph ) ) {
			return $graph;
		}
		foreach ( self::flatten( self::current_nodes() ) as $index => $node ) {
			$node  = Mentazia_GEO_Apply::inert( $node );
			$types = (array) $node['@type'];
			$found = null;
			foreach ( $graph as $key => $existing ) {
				if ( is_array( $existing ) && isset( $existing['@type'] ) && array_intersect( (array) $existing['@type'], $types ) ) {
					$found = $key;
					break;
				}
			}
			if ( null !== $found ) {
				$graph[ $found ] = $graph[ $found ] + $node;
			} elseif ( array_values( $graph ) === $graph ) {
				$graph[] = $node;
			} else {
				$graph[ 'mentazia_' . $index ] = $node;
			}
		}
		return $graph;
	}

	public static function print_jsonld() {
		if ( '' !== Mentazia_GEO_Apply::seo_plugin() ) {
			return;
		}
		foreach ( self::current_nodes() as $json ) {
			echo Mentazia_GEO_Generator::jsonld_script( array_merge( array( '@context' => 'https://schema.org' ), $json ) ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- JSON encoded with JSON_HEX_TAG.
		}
	}

	// --- Blocks after the content ----------------------------------------------------------

	public static function faq_html( $heading, array $items ) {
		$html = '<section class="mentazia-geo-faq">';
		if ( '' !== (string) $heading ) {
			$html .= '<h2>' . esc_html( $heading ) . '</h2>';
		}
		foreach ( $items as $item ) {
			$html .= '<h3>' . esc_html( $item['question'] ) . '</h3><p>' . esc_html( $item['answer'] ) . '</p>';
		}
		return $html . '</section>';
	}

	private static function draft_box( $html ) {
		return '<div class="mentazia-geo-draft" style="outline:2px dashed #996800;padding:12px;margin:16px 0"><p><strong>'
			. esc_html__( 'Mentazia draft: only editors see this block until it is published.', 'mentazia-geo' )
			. '</strong></p>' . $html . '</div>';
	}

	public static function content( $content ) {
		if ( ! Mentazia_GEO_Apply::enabled() || ! is_singular() || ! in_the_loop() || ! is_main_query() ) {
			return $content;
		}
		$post   = (int) get_the_ID();
		$editor = current_user_can( 'edit_post', $post );
		$blocks = array();
		foreach ( self::meta_map( $post, Mentazia_GEO_Apply::META_APPEND ) as $entry ) {
			$blocks[] = array( $entry['status'], wp_kses_post( $entry['html'] ) );
		}
		foreach ( self::meta_map( $post, Mentazia_GEO_Apply::META_FAQ ) as $entry ) {
			$blocks[] = array( $entry['status'], self::faq_html( $entry['heading'], $entry['items'] ) );
		}
		foreach ( $blocks as $block ) {
			if ( 'live' === $block[0] ) {
				$content .= $block[1];
			} elseif ( $editor ) {
				$content .= self::draft_box( $block[1] );
			}
		}
		return $content;
	}

	// --- Redirects ------------------------------------------------------------------------

	/**
	 * The redirect for a request URI, or null.
	 *
	 * @param string $uri REQUEST_URI.
	 */
	public static function redirect_for( $uri ) {
		$path  = (string) wp_parse_url( (string) $uri, PHP_URL_PATH );
		$query = (string) wp_parse_url( (string) $uri, PHP_URL_QUERY );
		$full  = $path . ( '' !== $query ? '?' . $query : '' );
		foreach ( get_option( Mentazia_GEO_Apply::REDIRECTS, array() ) as $redirect ) {
			$from = (string) $redirect['from'];
			if ( $full === $from || ( false === strpos( $from, '?' ) && untrailingslashit( $path ) === untrailingslashit( $from ) ) ) {
				return $redirect;
			}
		}
		return null;
	}

	public static function redirect() {
		if ( ! Mentazia_GEO_Apply::enabled() || empty( $_SERVER['REQUEST_URI'] ) ) {
			return;
		}
		$redirect = self::redirect_for( wp_unslash( $_SERVER['REQUEST_URI'] ) ); // phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- only compared with stored paths.
		if ( null === $redirect ) {
			return;
		}
		$origin = (string) wp_parse_url( home_url( '/' ), PHP_URL_SCHEME ) . '://' . (string) wp_parse_url( home_url( '/' ), PHP_URL_HOST );
		wp_safe_redirect( $origin . $redirect['to'], (int) $redirect['status'], 'Mentazia GEO' );
		exit;
	}

	// --- Product feed ------------------------------------------------------------------------

	public static function feed_url( $format ) {
		return home_url( '/mentazia-products.' . ( 'google-merchant' === $format ? 'xml' : 'json' ) );
	}

	/** The published, visible products, as plain arrays. */
	public static function products() {
		$rows = array();
		foreach ( wc_get_products( array( 'status' => 'publish', 'limit' => self::FEED_LIMIT, 'visibility' => 'catalog' ) ) as $product ) {
			$image  = $product->get_image_id() ? (string) wp_get_attachment_image_url( $product->get_image_id(), 'full' ) : '';
			$rows[] = array(
				'id'          => (string) ( $product->get_sku() ? $product->get_sku() : $product->get_id() ),
				'title'       => wp_strip_all_tags( $product->get_name() ),
				'description' => wp_strip_all_tags( $product->get_short_description() ? $product->get_short_description() : $product->get_description() ),
				'link'        => (string) $product->get_permalink(),
				'image'       => $image,
				'price'       => (string) $product->get_price(),
				'in_stock'    => (bool) $product->is_in_stock(),
			);
		}
		return $rows;
	}

	private static function money( $price, $currency ) {
		return '' === $price ? '' : number_format( (float) $price, 2, '.', '' ) . ' ' . $currency;
	}

	/**
	 * The feed in the asked format: JSON, OpenAI's product feed fields, or a Google Merchant RSS feed.
	 *
	 * @param array  $products From products().
	 * @param string $format   json | openai | google-merchant.
	 * @param array  $shop     name, url, currency.
	 */
	public static function feed_body( array $products, $format, array $shop ) {
		if ( 'google-merchant' === $format ) {
			$items = '';
			foreach ( $products as $p ) {
				$items .= '<item><g:id>' . esc_html( $p['id'] ) . '</g:id><title>' . esc_html( $p['title'] ) . '</title><description>' . esc_html( $p['description'] ) . '</description><link>' . esc_html( $p['link'] ) . '</link>'
					. ( '' !== $p['image'] ? '<g:image_link>' . esc_html( $p['image'] ) . '</g:image_link>' : '' )
					. '<g:price>' . esc_html( self::money( $p['price'], $shop['currency'] ) ) . '</g:price><g:availability>' . ( $p['in_stock'] ? 'in_stock' : 'out_of_stock' ) . '</g:availability><g:condition>new</g:condition><g:brand>' . esc_html( $shop['name'] ) . '</g:brand></item>';
			}
			return '<?xml version="1.0" encoding="UTF-8"?>' . "\n" . '<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel><title>' . esc_html( $shop['name'] ) . '</title><link>' . esc_html( $shop['url'] ) . '</link><description>' . esc_html( $shop['name'] ) . '</description>' . $items . '</channel></rss>';
		}
		$rows = array_map(
			function ( $p ) use ( $format, $shop ) {
				if ( 'openai' !== $format ) {
					return array_merge( $p, array( 'currency' => $shop['currency'] ) );
				}
				return array(
					'id'              => $p['id'],
					'title'           => $p['title'],
					'description'     => $p['description'],
					'link'            => $p['link'],
					'image_link'      => $p['image'],
					'price'           => self::money( $p['price'], $shop['currency'] ),
					'availability'    => $p['in_stock'] ? 'in_stock' : 'out_of_stock',
					'brand'           => $shop['name'],
					'seller_name'     => $shop['name'],
					'seller_url'      => $shop['url'],
					'enable_search'   => true,
					'enable_checkout' => false,
				);
			},
			$products
		);
		return (string) wp_json_encode( array( 'products' => $rows ), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE );
	}

	public static function serve_feed() {
		$feed = get_option( Mentazia_GEO_Apply::FEED, null );
		if ( ! is_array( $feed ) || ! Mentazia_GEO_Apply::enabled() || ! Mentazia_GEO_Apply::woocommerce() || empty( $_SERVER['REQUEST_URI'] ) ) {
			return;
		}
		$path = (string) wp_parse_url( wp_unslash( $_SERVER['REQUEST_URI'] ), PHP_URL_PATH ); // phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- only compared.
		if ( (string) wp_parse_url( self::feed_url( $feed['format'] ), PHP_URL_PATH ) !== $path ) {
			return;
		}
		$body = get_transient( 'mentazia_geo_feed' );
		if ( false === $body ) {
			$shop = array(
				'name'     => wp_strip_all_tags( get_bloginfo( 'name' ) ),
				'url'      => home_url( '/' ),
				'currency' => function_exists( 'get_woocommerce_currency' ) ? get_woocommerce_currency() : 'EUR',
			);
			$body = self::feed_body( self::products(), $feed['format'], $shop );
			set_transient( 'mentazia_geo_feed', $body, HOUR_IN_SECONDS );
		}
		status_header( 200 );
		header( 'Content-Type: ' . ( 'google-merchant' === $feed['format'] ? 'application/xml' : 'application/json' ) . '; charset=utf-8' );
		header( 'X-Content-Type-Options: nosniff' );
		echo $body; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- escaped XML or encoded JSON.
		exit;
	}
}

/** Puts back what each kind of change replaced. */
class Mentazia_GEO_Apply_Undo {

	public static function undo( $id, $kind, array $undo ) {
		$methods = array(
			'jsonld'         => 'jsonld',
			'local-business' => 'jsonld',
			'faq'            => 'faq',
			'page'           => 'page',
			'page-update'    => 'page_update',
			'meta'           => 'meta',
			'llms-txt'       => 'llms',
			'robots-rules'   => 'robots',
			'redirect'       => 'redirect',
			'product-feed'   => 'feed',
		);
		if ( isset( $methods[ $kind ] ) ) {
			call_user_func( array( __CLASS__, $methods[ $kind ] ), $id, $undo );
		}
	}

	private static function forget_meta( $post, $key, $id ) {
		$map = get_post_meta( $post, $key, true );
		if ( is_array( $map ) && isset( $map[ $id ] ) ) {
			unset( $map[ $id ] );
			if ( $map ) {
				update_post_meta( $post, $key, $map );
			} else {
				delete_post_meta( $post, $key );
			}
		}
	}

	private static function forget_option( $name, $id ) {
		$map = get_option( $name, array() );
		if ( is_array( $map ) && isset( $map[ $id ] ) ) {
			unset( $map[ $id ] );
			update_option( $name, $map, false );
		}
	}

	public static function jsonld( $id, array $undo ) {
		if ( ! empty( $undo['post'] ) ) {
			self::forget_meta( (int) $undo['post'], Mentazia_GEO_Apply::META_JSONLD, $id );
		} else {
			self::forget_option( Mentazia_GEO_Apply::SITE_JSONLD, $id );
		}
	}

	public static function faq( $id, array $undo ) {
		self::forget_meta( (int) $undo['post'], Mentazia_GEO_Apply::META_FAQ, $id );
	}

	/** A page Mentazia created goes to the bin, where the admin can still restore it. */
	public static function page( $id, array $undo ) {
		if ( ! empty( $undo['created'] ) ) {
			wp_trash_post( (int) $undo['created'] );
		}
	}

	public static function page_update( $id, array $undo ) {
		self::meta( $id, $undo );
		if ( ! empty( $undo['append'] ) ) {
			self::forget_meta( (int) $undo['append'], Mentazia_GEO_Apply::META_APPEND, $id );
		}
	}

	public static function meta( $id, array $undo ) {
		if ( isset( $undo['seo'] ) ) {
			Mentazia_GEO_Apply_Output::restore_seo( $undo['seo'], $id );
		}
	}

	/**
	 * Puts back the option a change replaced, unless a later change wrote over it:
	 * that change then inherits the value to put back.
	 */
	private static function restore_single( $id, array $undo, $option, $kind ) {
		$previous = isset( $undo['previous'] ) ? $undo['previous'] : null;
		if ( array_key_exists( 'wrote', $undo ) && get_option( $option, null ) !== $undo['wrote'] ) {
			Mentazia_GEO_Apply::hand_down(
				$id,
				function ( $other, $other_kind ) use ( $kind, $previous ) {
					if ( $other_kind !== $kind ) {
						return null;
					}
					$other['previous'] = $previous;
					return $other;
				}
			);
			return;
		}
		if ( null === $previous ) {
			delete_option( $option );
		} else {
			update_option( $option, $previous, false );
		}
	}

	public static function llms( $id, array $undo ) {
		$undo['previous'] = isset( $undo['previous'] ) && is_string( $undo['previous'] ) ? $undo['previous'] : null;
		self::restore_single( $id, $undo, Mentazia_GEO_Apply::LLMS, 'llms-txt' );
		delete_transient( 'mentazia_geo_llms' );
	}

	public static function robots( $id, array $undo ) {
		self::forget_option( Mentazia_GEO_Apply::ROBOTS, $id );
	}

	public static function redirect( $id, array $undo ) {
		self::forget_option( Mentazia_GEO_Apply::REDIRECTS, $id );
	}

	public static function feed( $id, array $undo ) {
		$undo['previous'] = isset( $undo['previous'] ) && is_array( $undo['previous'] ) ? $undo['previous'] : null;
		self::restore_single( $id, $undo, Mentazia_GEO_Apply::FEED, 'product-feed' );
		delete_transient( 'mentazia_geo_feed' );
	}
}
