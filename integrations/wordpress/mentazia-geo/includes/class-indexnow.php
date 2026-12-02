<?php
/**
 * IndexNow: tells Bing (and Yandex, Seznam, Naver) the moment a page is
 * published, updated or removed. The plugin creates its key, serves the key
 * file at /{key}.txt and sends the changed addresses once, at the end of the
 * request that changed them.
 *
 * @package Mentazia_GEO
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Mentazia_GEO_IndexNow {

	const ENDPOINT = 'https://api.indexnow.org/indexnow';
	const KEY      = 'mentazia_geo_indexnow_key';
	const LAST     = 'mentazia_geo_indexnow_last';

	/** @var Mentazia_GEO_IndexNow|null */
	private static $instance = null;

	/** @var string[] Addresses changed during this request. */
	private $queue = array();

	public static function instance() {
		if ( null === self::$instance ) {
			self::$instance = new self();
		}
		return self::$instance;
	}

	public function register() {
		add_action( 'init', array( $this, 'serve_key_file' ), 0 );
		add_action( 'transition_post_status', array( $this, 'on_status_change' ), 10, 3 );
		add_action( 'shutdown', array( $this, 'flush' ) );
	}

	/** 32 hexadecimal characters, created once. */
	public static function key() {
		$key = (string) get_option( self::KEY, '' );
		if ( ! self::valid_key( $key ) ) {
			$key = bin2hex( random_bytes( 16 ) );
			update_option( self::KEY, $key, true );
		}
		return $key;
	}

	public static function valid_key( $key ) {
		return 1 === preg_match( '/^[a-zA-Z0-9-]{8,128}$/', (string) $key );
	}

	private static function enabled() {
		$settings = Mentazia_GEO_Plugin::settings();
		return ! empty( $settings['indexnow'] ) && '0' !== (string) get_option( 'blog_public', '1' );
	}

	/** Whether this request asks for the key file at the site's root. */
	public static function is_key_request( $request_uri, $home_path, $key ) {
		$path = (string) wp_parse_url( (string) $request_uri, PHP_URL_PATH );
		return $path === rtrim( (string) $home_path, '/' ) . '/' . $key . '.txt';
	}

	public function serve_key_file() {
		if ( ! self::enabled() || empty( $_SERVER['REQUEST_URI'] ) ) {
			return;
		}
		$key = self::key();
		$uri = wp_unslash( $_SERVER['REQUEST_URI'] ); // phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- only its path is compared.
		if ( ! self::is_key_request( $uri, (string) wp_parse_url( home_url( '/' ), PHP_URL_PATH ), $key ) ) {
			return;
		}
		status_header( 200 );
		header( 'Content-Type: text/plain; charset=utf-8' );
		header( 'X-Content-Type-Options: nosniff' );
		echo $key; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- validated [a-zA-Z0-9-] only.
		exit;
	}

	/**
	 * A public post went live, changed while live, or left (trash, draft,
	 * private): its address is sent, so engines add, refresh or drop it.
	 */
	public function on_status_change( $new_status, $old_status, $post ) {
		if ( ! self::enabled() || ! is_object( $post ) ) {
			return;
		}
		if ( ( defined( 'DOING_AUTOSAVE' ) && DOING_AUTOSAVE ) || wp_is_post_revision( $post ) || wp_is_post_autosave( $post ) ) {
			return;
		}
		$type = get_post_type_object( $post->post_type );
		if ( ! $type || empty( $type->public ) ) {
			return;
		}
		if ( 'publish' !== $new_status && 'publish' !== $old_status ) {
			return;
		}
		$url = get_permalink( $post );
		if ( $url ) {
			$this->queue[] = $url;
		}
	}

	/**
	 * The body of a submission: only addresses on the site's own host, each
	 * once, at most 10,000.
	 */
	public static function payload( array $urls, $home_url, $key ) {
		$host = (string) wp_parse_url( $home_url, PHP_URL_HOST );
		$kept = array();
		foreach ( $urls as $url ) {
			$url = (string) $url;
			if ( wp_parse_url( $url, PHP_URL_HOST ) === $host && preg_match( '#^https?://#', $url ) ) {
				$kept[ $url ] = true;
			}
		}
		if ( ! $kept || '' === $host ) {
			return null;
		}
		return array(
			'host'        => $host,
			'key'         => $key,
			'keyLocation' => rtrim( $home_url, '/' ) . '/' . $key . '.txt',
			'urlList'     => array_slice( array_keys( $kept ), 0, 10000 ),
		);
	}

	/** Sends this request's changes without making the editor wait for the answer. */
	public function flush() {
		if ( ! $this->queue ) {
			return;
		}
		$urls        = $this->queue;
		$this->queue = array();
		self::send( $urls, false );
	}

	/**
	 * @param string[] $urls     Addresses to send.
	 * @param bool     $blocking Wait for the answer (for the "Send now" button).
	 * @return int|null HTTP status when blocking.
	 */
	public static function send( array $urls, $blocking ) {
		$payload = self::payload( $urls, home_url( '/' ), self::key() );
		if ( null === $payload ) {
			return null;
		}
		$response = wp_remote_post(
			self::ENDPOINT,
			array(
				'timeout'  => $blocking ? 20 : 3,
				'blocking' => $blocking,
				'headers'  => array( 'Content-Type' => 'application/json; charset=utf-8' ),
				'body'     => wp_json_encode( $payload ),
			)
		);
		$status = $blocking && ! is_wp_error( $response ) ? (int) wp_remote_retrieve_response_code( $response ) : null;
		update_option(
			self::LAST,
			array(
				'at'     => time(),
				'count'  => count( $payload['urlList'] ),
				'status' => $status,
			),
			false
		);
		return $status;
	}

	/** Every public page and the latest posts, for the "Send all" button. */
	public static function all_urls() {
		$urls  = array( home_url( '/' ) );
		$types = get_post_types( array( 'public' => true ), 'names' );
		unset( $types['attachment'] );
		$posts = get_posts(
			array(
				'post_type'      => array_values( $types ),
				'post_status'    => 'publish',
				'posts_per_page' => 1000,
				'has_password'   => false,
				'fields'         => 'ids',
			)
		);
		foreach ( $posts as $id ) {
			$urls[] = get_permalink( $id );
		}
		return $urls;
	}
}
