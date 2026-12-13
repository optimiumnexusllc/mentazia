<?php
/**
 * Applies the fixes on the public site: robots.txt rules, /llms.txt and the
 * homepage Organization JSON-LD. Each one can be turned off, and none applies
 * while the site asks search engines not to index it.
 *
 * @package Mentazia_GEO
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Mentazia_GEO_Plugin {

	const OPTION   = 'mentazia_geo_settings';
	const SNAPSHOT = 'mentazia_geo_snapshot';
	const CRON     = 'mentazia_geo_sync';

	/** @var Mentazia_GEO_Plugin|null */
	private static $instance = null;

	public static function instance() {
		if ( null === self::$instance ) {
			self::$instance = new self();
		}
		return self::$instance;
	}

	public static function defaults() {
		return array(
			'robots'            => true,
			'allow_training'    => true,
			'llms'              => true,
			'schema'            => true,
			'schema_force'      => false,
			'canonical'         => true,
			'indexnow'          => true,
			'same_as'           => '',
			'api_base'          => '',
			'api_key'           => '',
			'brand_id'          => '',
			'site_verification' => '',
			'apply_enabled'     => false,
			'apply_publish'     => false,
		);
	}

	public static function settings() {
		$stored = get_option( self::OPTION, array() );
		return array_merge( self::defaults(), is_array( $stored ) ? $stored : array() );
	}

	public function register() {
		add_filter( 'robots_txt', array( $this, 'filter_robots' ), 20, 2 );
		add_action( 'init', array( $this, 'serve_llms' ), 0 );
		add_action( 'wp_head', array( $this, 'print_schema' ), 5 );
		add_action( 'wp_head', array( $this, 'print_canonical' ), 4 );
		add_action( 'wp_head', array( $this, 'print_verification' ), 1 );
		add_action( self::CRON, array( __CLASS__, 'sync' ) );
		add_filter( 'gettext', array( __CLASS__, 'translate' ), 10, 3 );
		add_action( 'init', array( __CLASS__, 'load_textdomain' ) );
		add_action( 'save_post', array( __CLASS__, 'forget_llms' ) );
		add_action( 'update_option_blogname', array( __CLASS__, 'forget_llms' ) );
		add_action( 'update_option_blogdescription', array( __CLASS__, 'forget_llms' ) );
	}

	/** The cached llms.txt is rebuilt after content or site identity changes. */
	public static function forget_llms() {
		delete_transient( 'mentazia_geo_llms' );
	}

	public static function activate() {
		if ( ! wp_next_scheduled( self::CRON ) ) {
			wp_schedule_event( time() + HOUR_IN_SECONDS, 'daily', self::CRON );
		}
	}

	public static function deactivate() {
		wp_clear_scheduled_hook( self::CRON );
	}

	public static function load_textdomain() {
		load_plugin_textdomain( 'mentazia-geo', false, dirname( plugin_basename( MENTAZIA_GEO_FILE ) ) . '/languages' );
	}

	/**
	 * French without compiled .mo files: the bundled strings answer for any fr_* locale
	 * unless WordPress already has a translation loaded.
	 */
	public static function translate( $translation, $text, $domain ) {
		static $french = null;
		if ( 'mentazia-geo' !== $domain || $translation !== $text ) {
			return $translation;
		}
		$locale = function_exists( 'determine_locale' ) ? determine_locale() : get_locale();
		if ( 0 !== strpos( (string) $locale, 'fr' ) ) {
			return $translation;
		}
		if ( null === $french ) {
			$french = include MENTAZIA_GEO_DIR . 'languages/fr.php';
		}
		return isset( $french[ $text ] ) ? $french[ $text ] : $translation;
	}

	/** The site asked search engines not to index it, so nothing is opened to crawlers. */
	private static function private_site() {
		return '0' === (string) get_option( 'blog_public', '1' );
	}

	public function filter_robots( $output, $public ) {
		$settings = self::settings();
		if ( ! $public || self::private_site() ) {
			return $output;
		}
		if ( $settings['robots'] ) {
			$admin   = (string) wp_parse_url( admin_url(), PHP_URL_PATH );
			$sitemap = function_exists( 'get_sitemap_url' ) ? (string) get_sitemap_url( 'index' ) : '';
			if ( false !== stripos( (string) $output, 'Sitemap:' ) ) {
				$sitemap = '';
			}
			$output  .= Mentazia_GEO_Generator::robots_rules( (bool) $settings['allow_training'], $admin ? $admin : '/wp-admin/', $sitemap );
			$snapshot = get_option( self::SNAPSHOT );
			if ( is_array( $snapshot ) && ! empty( $snapshot['robots'] ) ) {
				$extra = self::rules_not_in( (string) $snapshot['robots'], $output );
				if ( '' !== $extra ) {
					$output .= "\n# From your Mentazia audit\n" . $extra;
				}
			}
		}
		return self::applied_robots( $output );
	}

	/** Rules applied from Mentazia, for crawlers the file does not name yet. */
	private static function applied_robots( $output ) {
		$rules = class_exists( 'Mentazia_GEO_Apply' ) && Mentazia_GEO_Apply::enabled() ? get_option( Mentazia_GEO_Apply::ROBOTS, array() ) : array();
		$extra = is_array( $rules ) && $rules ? self::rules_not_in( implode( "\n", $rules ), (string) $output ) : '';
		return '' !== $extra ? $output . "\n# Applied from Mentazia\n" . $extra : $output;
	}

	/**
	 * The groups of $rules for crawlers that $output does not name yet, so a sync
	 * never gives a crawler two groups (robots.txt reads only the first one).
	 */
	private static function rules_not_in( $rules, $output ) {
		$named = array();
		if ( preg_match_all( '/^user-agent:\s*(\S+)/im', $output, $found ) ) {
			$named = array_map( 'strtolower', $found[1] );
		}
		$groups  = array();
		$current = null;
		$extra   = array();
		foreach ( explode( "\n", $rules ) as $line ) {
			$line = trim( $line );
			if ( preg_match( '/^user-agent:\s*(\S+)$/i', $line, $match ) ) {
				if ( null === $current || $current['rules'] ) {
					$groups[] = array(
						'agents' => array(),
						'rules'  => array(),
					);
					$current  = &$groups[ count( $groups ) - 1 ];
				}
				$current['agents'][] = $match[1];
			} elseif ( preg_match( '/^sitemap:/i', $line ) ) {
				if ( false === stripos( $output, $line ) ) {
					$extra[] = $line;
				}
			} elseif ( '' !== $line && 0 !== strpos( $line, '#' ) && null !== $current ) {
				$current['rules'][] = $line;
			}
		}
		unset( $current );
		$out = array();
		foreach ( $groups as $group ) {
			$agents = array_filter(
				$group['agents'],
				function ( $agent ) use ( $named ) {
					return ! in_array( strtolower( $agent ), $named, true );
				}
			);
			if ( $agents && $group['rules'] ) {
				foreach ( $agents as $agent ) {
					$out[] = 'User-agent: ' . $agent;
				}
				$out   = array_merge( $out, $group['rules'], array( '' ) );
			}
		}
		$out = array_merge( $out, $extra );
		return $out ? rtrim( implode( "\n", $out ) ) . "\n" : '';
	}

	/** Whether this request asks for /llms.txt at the site's root (subdirectory installs included). */
	public static function is_llms_request( $request_uri, $home_path ) {
		$path = (string) wp_parse_url( (string) $request_uri, PHP_URL_PATH );
		$root = rtrim( (string) $home_path, '/' );
		return $path === $root . '/llms.txt';
	}

	public function serve_llms() {
		$settings = self::settings();
		$mine     = class_exists( 'Mentazia_GEO_Apply' ) && Mentazia_GEO_Apply::enabled() ? get_option( Mentazia_GEO_Apply::LLMS, null ) : null;
		if ( ( ! $settings['llms'] && ! is_string( $mine ) ) || self::private_site() || empty( $_SERVER['REQUEST_URI'] ) ) {
			return;
		}
		$uri = wp_unslash( $_SERVER['REQUEST_URI'] ); // phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- only its path is compared.
		if ( ! self::is_llms_request( $uri, (string) wp_parse_url( home_url( '/' ), PHP_URL_PATH ) ) ) {
			return;
		}
		$body = get_transient( 'mentazia_geo_llms' );
		if ( is_string( $mine ) ) {
			$body = $mine;
		} elseif ( false === $body ) {
			$body = Mentazia_GEO_Generator::llms_txt( self::site_summary() );
			set_transient( 'mentazia_geo_llms', $body, HOUR_IN_SECONDS );
		}
		status_header( 200 );
		header( 'Content-Type: text/plain; charset=utf-8' );
		header( 'X-Content-Type-Options: nosniff' );
		header( 'Cache-Control: public, max-age=3600' );
		echo $body; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- plain text built and sanitized by the generator.
		exit;
	}

	/** The site's name, tagline and main content for llms.txt. */
	public static function site_summary() {
		$entry = function ( $post ) {
			$summary = has_excerpt( $post ) ? get_the_excerpt( $post ) : wp_trim_words( wp_strip_all_tags( (string) $post->post_content ), 25, '' );
			return array(
				'title'   => get_the_title( $post ),
				'url'     => get_permalink( $post ),
				'summary' => $summary,
			);
		};
		$pages = get_posts(
			array(
				'post_type'      => 'page',
				'post_status'    => 'publish',
				'posts_per_page' => 25,
				'orderby'        => array(
					'menu_order' => 'ASC',
					'title'      => 'ASC',
				),
				'has_password'   => false,
			)
		);
		$posts = get_posts(
			array(
				'post_type'      => 'post',
				'post_status'    => 'publish',
				'posts_per_page' => 15,
				'has_password'   => false,
			)
		);
		return apply_filters(
			'mentazia_geo_site_summary',
			array(
				'name'        => get_bloginfo( 'name' ),
				'description' => get_bloginfo( 'description' ),
				'url'         => home_url( '/' ),
				'pages'       => array_map( $entry, $pages ),
				'posts'       => array_map( $entry, $posts ),
			)
		);
	}

	/** An SEO plugin that already prints Organization data; two would contradict each other. */
	public static function seo_plugin_active() {
		return defined( 'WPSEO_VERSION' ) || defined( 'RANK_MATH_VERSION' ) || defined( 'AIOSEO_VERSION' ) || defined( 'SEOPRESS_VERSION' ) || class_exists( 'The_SEO_Framework\Load' );
	}

	/**
	 * WordPress prints a canonical on single posts and pages only, so a homepage
	 * that lists the latest posts has none. SEO plugins handle it themselves.
	 */
	public function print_canonical() {
		$settings = self::settings();
		if ( ! $settings['canonical'] || ! is_front_page() || ! is_home() || is_paged() || self::private_site() || self::seo_plugin_active() ) {
			return;
		}
		echo '<link rel="canonical" href="' . esc_url( home_url( '/' ) ) . '">' . "\n";
	}

	/**
	 * The verification token from what was pasted: the token itself, the whole
	 * meta tag or the DNS value. Null when nothing usable was found.
	 *
	 * @param string $input Pasted text.
	 */
	public static function verification_token( $input ) {
		$input = trim( (string) $input );
		if ( '' === $input ) {
			return '';
		}
		return 1 === preg_match( '/(?:^|[="\'\s])([a-f0-9]{32})(?:$|["\'\s>\/])/i', $input, $match ) ? strtolower( $match[1] ) : null;
	}

	/** Proves to Mentazia that this site belongs to the brand, so Search Console and GA4 can be linked. */
	public function print_verification() {
		$settings = self::settings();
		$token    = self::verification_token( $settings['site_verification'] );
		if ( ! $token || ! is_front_page() ) {
			return;
		}
		echo '<meta name="mentazia-site-verification" content="' . esc_attr( $token ) . '">' . "\n";
	}

	public function print_schema() {
		$settings = self::settings();
		if ( ! $settings['schema'] || ! is_front_page() || self::private_site() ) {
			return;
		}
		if ( self::seo_plugin_active() && ! $settings['schema_force'] ) {
			return;
		}
		if ( class_exists( 'Mentazia_GEO_Apply_Output' ) && Mentazia_GEO_Apply_Output::has_site_type( 'Organization' ) ) {
			return;
		}
		$logo    = '';
		$logo_id = (int) get_theme_mod( 'custom_logo' );
		if ( $logo_id ) {
			$logo = (string) wp_get_attachment_image_url( $logo_id, 'full' );
		} elseif ( has_site_icon() ) {
			$logo = (string) get_site_icon_url( 512 );
		}
		$node = Mentazia_GEO_Generator::organization(
			array(
				'name'        => get_bloginfo( 'name' ),
				'url'         => home_url( '/' ),
				'description' => get_bloginfo( 'description' ),
				'logo'        => $logo,
				'same_as'     => preg_split( '/\s+/', (string) $settings['same_as'] ),
			)
		);
		echo Mentazia_GEO_Generator::jsonld_script( $node ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- JSON encoded with JSON_HEX_TAG.
	}

	/**
	 * Refreshes the audit snapshot from Mentazia. Daily by cron, or from the settings page.
	 *
	 * @return true|WP_Error
	 */
	public static function sync() {
		$settings = self::settings();
		if ( '' === $settings['api_key'] || '' === $settings['brand_id'] ) {
			return new WP_Error( 'mentazia_settings', __( 'Enter your API key and brand ID.', 'mentazia-geo' ) );
		}
		$snapshot = Mentazia_GEO_Remote::fetch( $settings['api_base'], $settings['api_key'], $settings['brand_id'] );
		if ( is_wp_error( $snapshot ) ) {
			update_option( 'mentazia_geo_last_error', $snapshot->get_error_message(), false );
			return $snapshot;
		}
		$snapshot['synced_at'] = time();
		update_option( self::SNAPSHOT, $snapshot, false );
		delete_option( 'mentazia_geo_last_error' );
		return true;
	}
}
