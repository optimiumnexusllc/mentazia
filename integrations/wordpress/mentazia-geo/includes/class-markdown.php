<?php
/**
 * A Markdown version of each published post and page, for AI assistants: the
 * same article without menus, scripts, ads or widgets. It is served at the
 * page's address followed by .md (or ?format=md), to clients that ask for
 * text/markdown, listed in llms.txt, and announced in the HTML <head>.
 *
 * Serving it at the page's own address to AI answer crawlers is a separate
 * option, off by default: the Markdown must stay a faithful copy of the page
 * (otherwise it is cloaking), and search engine crawlers never receive it.
 *
 * The conversion and every decision are pure functions, tested on their own.
 *
 * @package Mentazia_GEO
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Mentazia_GEO_Markdown {

	const OPTION    = 'mentazia_geo_markdown';
	const MEASURE   = 'mentazia_geo_markdown_measure';
	const FULL      = 'mentazia_geo_llms_full';
	const FULL_CAP  = 500000;
	const MAX_PAGES = 5;

	/** Search engine crawlers: they always get the HTML page, whatever the settings. */
	const SEARCH_ENGINES = '/googlebot|google-inspectiontool|googleother|google-extended|adsbot|mediapartners-google|storebot-google|bingbot|bingpreview|msnbot|adidxbot|yandex|baiduspider|duckduckbot|applebot/i';

	/** Elements that are never part of an article's text. */
	const SKIPPED = array( 'script', 'style', 'noscript', 'iframe', 'form', 'button', 'input', 'select', 'textarea', 'nav', 'aside', 'footer', 'header', 'svg', 'canvas', 'template', 'object', 'embed', 'ins', 'video', 'audio', 'map', 'dialog' );

	/** Class or id names of ads, share buttons and widgets that plugins add to the content. */
	const NOISE = '/(^|[\s_-])(ads?|adsbygoogle|advert|advertisement|sponsored|sharedaddy|sharing|share-buttons|social-share|jp-relatedposts|related-posts|newsletter|widget|cookie|popup)([\s_-]|$)/i';

	/** @var Mentazia_GEO_Markdown|null */
	private static $instance = null;

	public static function instance() {
		if ( null === self::$instance ) {
			self::$instance = new self();
		}
		return self::$instance;
	}

	public static function defaults() {
		return array(
			'enabled' => true,
			'bots'    => false,
			'full'    => false,
		);
	}

	public static function settings() {
		$stored = get_option( self::OPTION, array() );
		return array_merge( self::defaults(), is_array( $stored ) ? $stored : array() );
	}

	public function register() {
		add_action( 'wp_loaded', array( $this, 'serve_md_path' ), 5 );
		add_action( 'init', array( $this, 'serve_llms_full' ), 0 );
		add_action( 'template_redirect', array( $this, 'negotiate' ), 0 );
		add_action( 'wp_head', array( $this, 'print_alternate' ), 6 );
		add_filter( 'mentazia_geo_site_summary', array( __CLASS__, 'llms_links' ) );
		add_action( 'save_post', array( __CLASS__, 'forget' ) );
		if ( is_admin() ) {
			add_action( 'admin_init', array( __CLASS__, 'register_setting' ) );
			add_action( 'admin_post_mentazia_geo_markdown_measure', array( __CLASS__, 'handle_measure' ) );
		}
	}

	public static function forget() {
		delete_transient( self::FULL );
	}

	// ── Pure functions ─────────────────────────────────────────────────────

	/**
	 * The .md address of a page: "/guide/" becomes "/guide.md", the homepage
	 * "/index.md", and an address with a query string gets "format=md".
	 *
	 * @param string $url The page's permalink.
	 */
	public static function markdown_url( $url ) {
		$url   = (string) $url;
		$parts = parse_url( $url );
		if ( ! is_array( $parts ) || empty( $parts['host'] ) ) {
			return '';
		}
		if ( ! empty( $parts['query'] ) ) {
			return $url . '&format=md';
		}
		$path = isset( $parts['path'] ) ? rtrim( $parts['path'], '/' ) : '';
		$base = $parts['scheme'] . '://' . $parts['host'] . ( isset( $parts['port'] ) ? ':' . $parts['port'] : '' );
		return $base . ( '' === $path ? '/index' : $path ) . '.md';
	}

	/**
	 * The page path a ".md" request stands for, relative to the site's root, or
	 * null when the request is not for a .md address.
	 *
	 * @param string $request_uri The request's URI.
	 * @param string $home_path   The site's path, e.g. "/" or "/blog/".
	 */
	public static function md_request_path( $request_uri, $home_path ) {
		$path = (string) parse_url( (string) $request_uri, PHP_URL_PATH );
		$root = rtrim( (string) $home_path, '/' );
		if ( ! preg_match( '#^(.+)\.md$#', $path, $match ) || ( '' !== $root && 0 !== strpos( $path, $root . '/' ) ) ) {
			return null;
		}
		$page = substr( $match[1], strlen( $root ) );
		if ( false !== strpos( $page, '..' ) || '' === trim( $page, '/' ) ) {
			return null;
		}
		return '/index' === $page ? '/' : $page . '/';
	}

	/**
	 * Whether an Accept header asks for Markdown at least as much as for HTML.
	 * Browsers ask for text/html, so they always get the page.
	 *
	 * @param string $accept The Accept header.
	 */
	public static function prefers_markdown( $accept ) {
		$markdown = 0.0;
		$html     = 0.0;
		foreach ( explode( ',', strtolower( (string) $accept ) ) as $range ) {
			$parts = array_map( 'trim', explode( ';', $range ) );
			$type  = array_shift( $parts );
			$q     = 1.0;
			foreach ( $parts as $param ) {
				if ( preg_match( '/^q=([0-9.]+)$/', $param, $match ) ) {
					$q = (float) $match[1];
				}
			}
			if ( in_array( $type, array( 'text/markdown', 'text/x-markdown' ), true ) ) {
				$markdown = max( $markdown, $q );
			} elseif ( in_array( $type, array( 'text/html', 'application/xhtml+xml' ), true ) ) {
				$html = max( $html, $q );
			}
		}
		return $markdown > 0 && $markdown >= $html;
	}

	/**
	 * An AI assistant fetching a page to answer a question now. Search engine
	 * crawlers are excluded first, whatever else their user agent contains.
	 *
	 * @param string $user_agent The User-Agent header.
	 */
	public static function is_answer_bot( $user_agent ) {
		$user_agent = (string) $user_agent;
		if ( '' === $user_agent || preg_match( self::SEARCH_ENGINES, $user_agent ) ) {
			return false;
		}
		foreach ( Mentazia_GEO_Generator::ANSWER_CRAWLERS as $agent ) {
			if ( false !== stripos( $user_agent, $agent ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Why this request gets the Markdown version at the page's own address:
	 * "format", "accept", "bot", or "" for the HTML page.
	 *
	 * @param array $request format, accept, user_agent.
	 * @param array $settings The Markdown settings.
	 */
	public static function wants_markdown( array $request, array $settings ) {
		if ( empty( $settings['enabled'] ) ) {
			return '';
		}
		if ( isset( $request['format'] ) && 'md' === $request['format'] ) {
			return 'format';
		}
		if ( self::prefers_markdown( isset( $request['accept'] ) ? $request['accept'] : '' ) ) {
			return 'accept';
		}
		if ( ! empty( $settings['bots'] ) && self::is_answer_bot( isset( $request['user_agent'] ) ? $request['user_agent'] : '' ) ) {
			return 'bot';
		}
		return '';
	}

	/**
	 * Response headers for the Markdown version. At the page's own address the
	 * answer depends on Accept (and User-Agent when crawlers get it), so shared
	 * caches must not keep it for other visitors.
	 *
	 * @param string $canonical The HTML page's canonical address.
	 * @param string $modified  Last modification, as a Unix timestamp.
	 * @param bool   $same_url  Served at the page's own address (negotiated), not at .md.
	 * @param bool   $bots      Whether the option for AI crawlers is on.
	 * @param bool   $logged_in Whether the request comes from a signed-in user, whose answer no cache may keep.
	 */
	public static function headers( $canonical, $modified, $same_url, $bots, $logged_in = false ) {
		$headers = array(
			'Content-Type'           => 'text/markdown; charset=utf-8',
			'X-Content-Type-Options' => 'nosniff',
			'Link'                   => '<' . esc_url_raw( $canonical ) . '>; rel="canonical"',
			'Vary'                   => $bots ? 'Accept, User-Agent' : 'Accept',
			'Cache-Control'          => self::cache_control( $same_url ? 'private, max-age=300' : 'public, max-age=300', $logged_in ),
		);
		if ( $modified > 0 ) {
			$headers['Last-Modified'] = gmdate( 'D, d M Y H:i:s', (int) $modified ) . ' GMT';
		}
		return $headers;
	}

	/**
	 * Cache-Control for a Markdown answer: nothing a signed-in user receives may be stored by a shared cache.
	 *
	 * @param string $otherwise The value for anonymous visitors.
	 * @param bool   $logged_in Whether the request comes from a signed-in user.
	 */
	public static function cache_control( $otherwise, $logged_in ) {
		return $logged_in ? 'private, no-store' : $otherwise;
	}

	/**
	 * Runs $render as an anonymous visitor, then restores the current user: content filters (membership plugins,
	 * shortcodes) then show only what anyone may read, whoever made the request that builds a cached copy.
	 *
	 * @param callable $render Builds the output.
	 */
	public static function as_visitor( $render ) {
		$user = get_current_user_id();
		wp_set_current_user( 0 );
		try {
			return call_user_func( $render );
		} finally {
			wp_set_current_user( $user );
		}
	}

	/** One line of plain text from HTML. */
	public static function plain( $html ) {
		$text = html_entity_decode( strip_tags( (string) $html ), ENT_QUOTES | ENT_HTML5, 'UTF-8' );
		return trim( preg_replace( '/\s+/u', ' ', $text ) );
	}

	/**
	 * The page as a Markdown document: metadata, title, standfirst, content.
	 *
	 * @param array $page title, url, excerpt, author, published, modified, language, content (HTML).
	 * @param bool  $front_matter Start with a YAML block of metadata (single page) or a source line (llms-full.txt).
	 */
	public static function document( array $page, $front_matter = true ) {
		$get     = function ( $key ) use ( $page ) {
			return isset( $page[ $key ] ) ? (string) $page[ $key ] : '';
		};
		$title   = self::plain( $get( 'title' ) );
		$excerpt = self::plain( $get( 'excerpt' ) );
		$meta    = array_filter(
			array(
				'title'     => $title,
				'url'       => $get( 'url' ),
				'author'    => self::plain( $get( 'author' ) ),
				'published' => $get( 'published' ),
				'updated'   => $get( 'modified' ),
				'language'  => $get( 'language' ),
			),
			'strlen'
		);
		$out = array();
		if ( $front_matter ) {
			$out[] = '---';
			foreach ( $meta as $key => $value ) {
				$out[] = $key . ': ' . json_encode( $value, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE );
			}
			$out[] = '---';
			$out[] = '';
		}
		$out[] = '# ' . ( '' !== $title ? $title : 'Untitled' );
		$out[] = '';
		if ( ! $front_matter ) {
			$source = array( 'Source: ' . $get( 'url' ) );
			if ( isset( $meta['updated'] ) ) {
				$source[] = 'Updated: ' . $meta['updated'];
			}
			$out[] = implode( ' · ', $source );
			$out[] = '';
		}
		if ( '' !== $excerpt ) {
			$out[] = '> ' . $excerpt;
			$out[] = '';
		}
		$out[] = self::html_to_markdown( $get( 'content' ), $get( 'url' ) );
		return rtrim( implode( "\n", $out ) ) . "\n";
	}

	/**
	 * llms-full.txt: the site's summary, then every page in Markdown, stopping
	 * before the size cap.
	 *
	 * @param array $site  name, description.
	 * @param array $pages Pages as given to document().
	 * @param int   $cap   Maximum size in bytes.
	 */
	public static function llms_full( array $site, array $pages, $cap = self::FULL_CAP ) {
		$head = '# ' . self::plain( isset( $site['name'] ) ? $site['name'] : 'Website' ) . "\n\n";
		if ( ! empty( $site['description'] ) ) {
			$head .= '> ' . self::plain( $site['description'] ) . "\n\n";
		}
		$body = $head;
		$left = count( $pages );
		foreach ( $pages as $page ) {
			$doc = "\n" . self::document( $page, false ) . "\n---\n";
			if ( strlen( $body ) + strlen( $doc ) > $cap ) {
				break;
			}
			$body .= $doc;
			--$left;
		}
		if ( $left > 0 ) {
			$body .= "\n" . sprintf( '%d more page(s) left out to keep this file small: see llms.txt.', $left ) . "\n";
		}
		return $body;
	}

	/**
	 * Size of the HTML page against its Markdown version. Tokens are estimated
	 * at about four characters each, the usual rule of thumb.
	 *
	 * @param string $html     The full HTML page.
	 * @param string $markdown Its Markdown version.
	 */
	public static function measure( $html, $markdown ) {
		$html_bytes = strlen( (string) $html );
		$md_bytes   = strlen( (string) $markdown );
		$chars      = function ( $text ) {
			return function_exists( 'mb_strlen' ) ? mb_strlen( $text, 'UTF-8' ) : strlen( $text );
		};
		return array(
			'html_bytes'  => $html_bytes,
			'md_bytes'    => $md_bytes,
			'html_tokens' => (int) ceil( $chars( (string) $html ) / 4 ),
			'md_tokens'   => (int) ceil( $chars( (string) $markdown ) / 4 ),
			'saved'       => $html_bytes > 0 ? (int) round( 100 * ( 1 - $md_bytes / $html_bytes ) ) : 0,
		);
	}

	// ── HTML to Markdown ───────────────────────────────────────────────────

	/**
	 * The article's HTML as Markdown: headings, paragraphs, lists, links,
	 * tables, quotes, code and FAQs, without scripts, forms or widgets.
	 *
	 * @param string $html     The rendered content.
	 * @param string $base_url Address relative links are resolved against.
	 */
	public static function html_to_markdown( $html, $base_url = '' ) {
		$html = (string) $html;
		if ( '' === trim( $html ) ) {
			return '';
		}
		if ( ! class_exists( 'DOMDocument' ) ) {
			return self::paragraphs( $html );
		}
		$doc      = new DOMDocument();
		$previous = libxml_use_internal_errors( true );
		$doc->loadHTML( '<?xml encoding="UTF-8"><html><body>' . $html . '</body></html>', LIBXML_NONET );
		libxml_clear_errors();
		libxml_use_internal_errors( $previous );
		$body = $doc->getElementsByTagName( 'body' )->item( 0 );
		if ( ! $body ) {
			return self::paragraphs( $html );
		}
		$converter = new self();
		$markdown  = $converter->children( $body, (string) $base_url );
		$markdown  = preg_replace( '/[ \t]+\n/', "\n", $markdown );
		return trim( preg_replace( '/\n{3,}/', "\n\n", $markdown ) );
	}

	/** Without the DOM extension: the text, one paragraph per block. */
	private static function paragraphs( $html ) {
		$html  = preg_replace( '#<(script|style|noscript|iframe|form|nav|aside)\b.*?</\1>#is', ' ', $html );
		$html  = preg_replace( '#</(p|div|h[1-6]|li|tr|blockquote|section)>#i', "\n\n", $html );
		$parts = array_filter( array_map( array( __CLASS__, 'plain' ), explode( "\n\n", $html ) ), 'strlen' );
		return implode( "\n\n", $parts );
	}

	private function children( DOMNode $node, $base ) {
		$out = '';
		foreach ( $node->childNodes as $child ) {
			$out .= $this->node( $child, $base );
		}
		return $out;
	}

	private function node( DOMNode $node, $base ) {
		if ( XML_TEXT_NODE === $node->nodeType ) {
			return preg_replace( '/\s+/u', ' ', $node->nodeValue );
		}
		if ( XML_ELEMENT_NODE !== $node->nodeType || ! ( $node instanceof DOMElement ) ) {
			return '';
		}
		$tag = strtolower( $node->nodeName );
		if ( in_array( $tag, self::SKIPPED, true ) || self::is_noise( $node ) ) {
			return '';
		}
		if ( preg_match( '/(schema-faq-question|rank-math-question)/', $node->getAttribute( 'class' ) ) ) {
			return $this->block( '### ' . self::line( $this->children( $node, $base ) ) );
		}
		return $this->element( $node, $tag, $base );
	}

	private static function is_noise( DOMElement $node ) {
		$names = trim( $node->getAttribute( 'class' ) . ' ' . $node->getAttribute( 'id' ) );
		return '' !== $names && 1 === preg_match( self::NOISE, $names );
	}

	private function element( DOMElement $node, $tag, $base ) {
		if ( preg_match( '/^h([1-6])$/', $tag, $match ) ) {
			return $this->block( str_repeat( '#', max( 2, (int) $match[1] ) ) . ' ' . self::line( $this->children( $node, $base ) ) );
		}
		switch ( $tag ) {
			case 'br':
				return "\n";
			case 'hr':
				return $this->block( '---' );
			case 'strong':
			case 'b':
				return self::wrap( $this->children( $node, $base ), '**' );
			case 'em':
			case 'i':
				return self::wrap( $this->children( $node, $base ), '*' );
			case 'del':
			case 's':
				return self::wrap( $this->children( $node, $base ), '~~' );
			case 'code':
				return self::wrap( $node->textContent, '`' );
			case 'a':
				return $this->link( $node, $base );
			case 'img':
				return $this->image( $node, $base );
			case 'ul':
			case 'ol':
				return $this->block( $this->items( $node, 'ol' === $tag, $base ) );
			case 'blockquote':
				return $this->block( self::prefix_lines( trim( $this->children( $node, $base ) ), '> ' ) );
			case 'pre':
				return $this->block( "```\n" . rtrim( $node->textContent ) . "\n```" );
			case 'table':
				return $this->block( $this->table( $node, $base ) );
			case 'summary':
			case 'dt':
				return $this->block( '### ' . self::line( $this->children( $node, $base ) ) );
			default:
				return $this->container( $node, $tag, $base );
		}
	}

	private function container( DOMElement $node, $tag, $base ) {
		$blocks = array( 'p', 'div', 'section', 'article', 'main', 'figure', 'figcaption', 'details', 'dl', 'dd', 'address', 'center' );
		$inner  = $this->children( $node, $base );
		return in_array( $tag, $blocks, true ) ? $this->block( trim( $inner ) ) : $inner;
	}

	private function block( $markdown ) {
		return '' === trim( $markdown ) ? '' : "\n\n" . $markdown . "\n\n";
	}

	private static function line( $text ) {
		return trim( preg_replace( '/\s+/u', ' ', (string) $text ) );
	}

	private static function wrap( $text, $mark ) {
		$inner = trim( (string) $text );
		if ( '' === $inner ) {
			return (string) $text;
		}
		$lead  = preg_match( '/^\s/u', $text ) ? ' ' : '';
		$trail = preg_match( '/\s$/u', $text ) ? ' ' : '';
		return $lead . $mark . $inner . $mark . $trail;
	}

	private static function prefix_lines( $text, $prefix ) {
		return implode(
			"\n",
			array_map(
				function ( $line ) use ( $prefix ) {
					return rtrim( $prefix . $line );
				},
				explode( "\n", $text )
			)
		);
	}

	private static function absolute( $href, $base ) {
		$href = trim( (string) $href );
		if ( preg_match( '#^https?://#i', $href ) ) {
			return $href;
		}
		$parts = parse_url( (string) $base );
		if ( '' === $href || ! is_array( $parts ) || empty( $parts['host'] ) || ! preg_match( '#^/[^/]#', $href ) ) {
			return '';
		}
		return $parts['scheme'] . '://' . $parts['host'] . ( isset( $parts['port'] ) ? ':' . $parts['port'] : '' ) . $href;
	}

	private static function url_for_markdown( $url ) {
		return str_replace( array( ' ', '(', ')' ), array( '%20', '%28', '%29' ), $url );
	}

	private function link( DOMElement $node, $base ) {
		$text = self::line( $this->children( $node, $base ) );
		$url  = self::absolute( $node->getAttribute( 'href' ), $base );
		if ( '' === $text || '' === $url ) {
			return $text;
		}
		return '[' . str_replace( array( '[', ']' ), array( '\[', '\]' ), $text ) . '](' . self::url_for_markdown( $url ) . ')';
	}

	private function image( DOMElement $node, $base ) {
		$alt = self::line( $node->getAttribute( 'alt' ) );
		$src = self::absolute( $node->getAttribute( 'src' ), $base );
		if ( '' === $alt || '' === $src ) {
			return '';
		}
		return '![' . str_replace( array( '[', ']' ), '', $alt ) . '](' . self::url_for_markdown( $src ) . ')';
	}

	private function items( DOMElement $list, $ordered, $base ) {
		$lines  = array();
		$number = 0;
		foreach ( $list->childNodes as $item ) {
			if ( ! ( $item instanceof DOMElement ) || 'li' !== strtolower( $item->nodeName ) ) {
				continue;
			}
			++$number;
			$marker  = $ordered ? $number . '. ' : '- ';
			$content = array_values( array_filter( explode( "\n", trim( $this->children( $item, $base ) ) ), 'strlen' ) );
			if ( ! $content ) {
				continue;
			}
			$lines[] = $marker . trim( array_shift( $content ) );
			foreach ( $content as $line ) {
				$lines[] = str_repeat( ' ', strlen( $marker ) ) . $line;
			}
		}
		return implode( "\n", $lines );
	}

	private function table( DOMElement $table, $base ) {
		$rows = array();
		foreach ( $table->getElementsByTagName( 'tr' ) as $tr ) {
			$cells = array();
			foreach ( $tr->childNodes as $cell ) {
				if ( $cell instanceof DOMElement && in_array( strtolower( $cell->nodeName ), array( 'td', 'th' ), true ) ) {
					$cells[] = str_replace( '|', '\|', self::line( $this->children( $cell, $base ) ) );
				}
			}
			if ( $cells ) {
				$rows[] = $cells;
			}
		}
		if ( ! $rows ) {
			return '';
		}
		$width = max( array_map( 'count', $rows ) );
		$lines = array();
		foreach ( $rows as $index => $cells ) {
			$cells   = array_pad( $cells, $width, '' );
			$lines[] = '| ' . implode( ' | ', $cells ) . ' |';
			if ( 0 === $index ) {
				$lines[] = '|' . str_repeat( ' --- |', $width );
			}
		}
		return implode( "\n", $lines );
	}

	// ── WordPress ──────────────────────────────────────────────────────────

	private static function active() {
		$settings = self::settings();
		return ! empty( $settings['enabled'] ) && '0' !== (string) get_option( 'blog_public', '1' );
	}

	/** The post types that get a Markdown version. */
	private static function post_types() {
		return (array) apply_filters( 'mentazia_geo_markdown_post_types', array( 'post', 'page' ) );
	}

	/**
	 * Only what anyone may read: published, no password, a public post type,
	 * and not hidden from search engines by Yoast SEO or Rank Math.
	 *
	 * @param WP_Post|null $post The post.
	 */
	public static function servable( $post ) {
		if ( ! is_object( $post ) || empty( $post->ID ) || 'publish' !== $post->post_status || '' !== (string) $post->post_password ) {
			return false;
		}
		if ( ! in_array( $post->post_type, self::post_types(), true ) || ! is_post_type_viewable( $post->post_type ) ) {
			return false;
		}
		if ( '1' === (string) get_post_meta( $post->ID, '_yoast_wpseo_meta-robots-noindex', true ) ) {
			return false;
		}
		$rank_math = get_post_meta( $post->ID, 'rank_math_robots', true );
		return ! ( is_array( $rank_math ) && in_array( 'noindex', $rank_math, true ) );
	}

	/** The canonical address an SEO plugin set for the post, or WordPress's own. */
	private static function canonical( $post ) {
		foreach ( array( '_yoast_wpseo_canonical', 'rank_math_canonical_url' ) as $key ) {
			$custom = (string) get_post_meta( $post->ID, $key, true );
			if ( preg_match( '#^https?://#i', $custom ) ) {
				return $custom;
			}
		}
		$url = function_exists( 'wp_get_canonical_url' ) ? wp_get_canonical_url( $post ) : '';
		return $url ? $url : get_permalink( $post );
	}

	/** The standfirst: the excerpt, or the SEO description when it has no template variables. */
	private static function excerpt( $post ) {
		if ( has_excerpt( $post ) ) {
			return get_the_excerpt( $post );
		}
		foreach ( array( '_yoast_wpseo_metadesc', 'rank_math_description' ) as $key ) {
			$description = (string) get_post_meta( $post->ID, $key, true );
			if ( '' !== $description && false === strpos( $description, '%' ) ) {
				return $description;
			}
		}
		return '';
	}

	/** What document() needs, read from WordPress as an anonymous visitor would see it. */
	public static function page( $post ) {
		return self::as_visitor(
			function () use ( $post ) {
				return self::read_page( $post );
			}
		);
	}

	private static function read_page( $post ) {
		$previous        = isset( $GLOBALS['post'] ) ? $GLOBALS['post'] : null;
		$GLOBALS['post'] = $post; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- the_content filters read the current post.
		setup_postdata( $post );
		$content         = apply_filters( 'the_content', $post->post_content ); // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- core hook.
		$GLOBALS['post'] = $previous; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- restored.
		if ( $previous ) {
			setup_postdata( $previous );
		}
		return array(
			'title'     => get_the_title( $post ),
			'url'       => self::canonical( $post ),
			'excerpt'   => self::excerpt( $post ),
			'author'    => get_the_author_meta( 'display_name', $post->post_author ),
			'published' => get_post_time( 'c', true, $post ),
			'modified'  => get_post_modified_time( 'c', true, $post ),
			'language'  => get_bloginfo( 'language' ),
			'content'   => $content,
		);
	}

	private static function request_path() {
		return isset( $_SERVER['REQUEST_URI'] ) ? wp_unslash( $_SERVER['REQUEST_URI'] ) : ''; // phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- only its path is compared.
	}

	private static function home_path() {
		return (string) wp_parse_url( home_url( '/' ), PHP_URL_PATH );
	}

	/** The post a .md address stands for: the static front page for /index.md. */
	private static function post_for_path( $path ) {
		if ( '/' === $path ) {
			$front = 'page' === get_option( 'show_on_front' ) ? (int) get_option( 'page_on_front' ) : 0;
			return $front ? get_post( $front ) : null;
		}
		$id = url_to_postid( home_url( $path ) );
		return $id ? get_post( $id ) : null;
	}

	/** /page.md: answered before WordPress looks for a page by that name. */
	public function serve_md_path() {
		if ( ! self::active() ) {
			return;
		}
		$path = self::md_request_path( self::request_path(), self::home_path() );
		if ( null === $path ) {
			return;
		}
		$post = self::post_for_path( $path );
		if ( self::servable( $post ) ) {
			self::output( $post, false );
		}
	}

	/** The page's own address, for ?format=md, Accept: text/markdown or (when allowed) an AI answer crawler. */
	public function negotiate() {
		if ( ! self::active() || ! is_singular() ) {
			return;
		}
		$post = get_queried_object();
		if ( ! self::servable( $post ) ) {
			return;
		}
		$settings = self::settings();
		$reason   = self::wants_markdown(
			array(
				'format'     => isset( $_GET['format'] ) ? sanitize_key( wp_unslash( $_GET['format'] ) ) : '', // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- read-only content choice.
				'accept'     => isset( $_SERVER['HTTP_ACCEPT'] ) ? sanitize_text_field( wp_unslash( $_SERVER['HTTP_ACCEPT'] ) ) : '',
				'user_agent' => isset( $_SERVER['HTTP_USER_AGENT'] ) ? sanitize_text_field( wp_unslash( $_SERVER['HTTP_USER_AGENT'] ) ) : '',
			),
			$settings
		);
		if ( '' === $reason ) {
			header( 'Vary: ' . ( empty( $settings['bots'] ) ? 'Accept' : 'Accept, User-Agent' ), false );
			return;
		}
		self::output( $post, true );
	}

	private static function output( $post, $same_url ) {
		$settings = self::settings();
		$markdown = self::document( self::page( $post ) );
		// Page caches (WP Super Cache, W3 Total Cache, WP Rocket, LiteSpeed) must not serve this to people.
		if ( ! defined( 'DONOTCACHEPAGE' ) ) {
			define( 'DONOTCACHEPAGE', true );
		}
		status_header( 200 );
		$headers = self::headers( self::canonical( $post ), (int) get_post_modified_time( 'U', true, $post ), $same_url, ! empty( $settings['bots'] ), is_user_logged_in() );
		foreach ( $headers as $name => $value ) {
			header( $name . ': ' . $value );
		}
		echo $markdown; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- text/markdown with nosniff, never HTML.
		exit;
	}

	public function print_alternate() {
		if ( ! self::active() || ! is_singular() ) {
			return;
		}
		$post = get_queried_object();
		if ( ! self::servable( $post ) ) {
			return;
		}
		$url = is_front_page() ? home_url( '/index.md' ) : self::markdown_url( get_permalink( $post ) );
		if ( '' !== $url ) {
			echo '<link rel="alternate" type="text/markdown" href="' . esc_url( $url ) . '" title="Markdown">' . "\n";
		}
	}

	/**
	 * llms.txt links to the Markdown versions, as llmstxt.org suggests, when
	 * they exist; other entries keep their page address.
	 *
	 * @param array $site The summary llms.txt is built from.
	 */
	public static function llms_links( $site ) {
		if ( ! self::active() || ! is_array( $site ) ) {
			return $site;
		}
		foreach ( array( 'pages', 'posts' ) as $section ) {
			if ( empty( $site[ $section ] ) || ! is_array( $site[ $section ] ) ) {
				continue;
			}
			foreach ( $site[ $section ] as $index => $item ) {
				$id = isset( $item['url'] ) ? url_to_postid( $item['url'] ) : 0;
				if ( $id && self::servable( get_post( $id ) ) ) {
					$site[ $section ][ $index ]['url'] = self::markdown_url( $item['url'] );
				}
			}
		}
		return $site;
	}

	/** /llms-full.txt, when turned on: the main pages and latest posts in full. */
	public function serve_llms_full() {
		$settings = self::settings();
		if ( ! self::active() || empty( $settings['full'] ) ) {
			return;
		}
		$path = (string) wp_parse_url( self::request_path(), PHP_URL_PATH );
		if ( rtrim( self::home_path(), '/' ) . '/llms-full.txt' !== $path ) {
			return;
		}
		$body = get_transient( self::FULL );
		if ( false === $body ) {
			$body = self::llms_full(
				array(
					'name'        => get_bloginfo( 'name' ),
					'description' => get_bloginfo( 'description' ),
				),
				array_map( array( __CLASS__, 'page' ), self::latest( 40 ) ),
				(int) apply_filters( 'mentazia_geo_llms_full_cap', self::FULL_CAP )
			);
			set_transient( self::FULL, $body, HOUR_IN_SECONDS );
		}
		status_header( 200 );
		header( 'Content-Type: text/plain; charset=utf-8' );
		header( 'X-Content-Type-Options: nosniff' );
		header( 'Cache-Control: ' . self::cache_control( 'public, max-age=3600', is_user_logged_in() ) );
		echo $body; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- plain text.
		exit;
	}

	/** Pages first, then the latest posts, only those that may be served. */
	private static function latest( $limit ) {
		$posts = get_posts(
			array(
				'post_type'      => self::post_types(),
				'post_status'    => 'publish',
				'posts_per_page' => $limit,
				'has_password'   => false,
				'orderby'        => array(
					'type' => 'ASC',
					'date' => 'DESC',
				),
			)
		);
		return array_values( array_filter( $posts, array( __CLASS__, 'servable' ) ) );
	}

	// ── Settings page ──────────────────────────────────────────────────────

	public static function register_setting() {
		register_setting(
			'mentazia_geo',
			self::OPTION,
			array(
				'type'              => 'array',
				'sanitize_callback' => array( __CLASS__, 'sanitize' ),
				'default'           => self::defaults(),
			)
		);
	}

	/**
	 * Unchecked boxes are off. llms.txt is rebuilt, since its links change.
	 *
	 * @param mixed $input Submitted values.
	 */
	public static function sanitize( $input ) {
		$input = is_array( $input ) ? $input : array();
		$clean = array();
		foreach ( array_keys( self::defaults() ) as $flag ) {
			$clean[ $flag ] = ! empty( $input[ $flag ] );
		}
		delete_transient( 'mentazia_geo_llms' );
		self::forget();
		return $clean;
	}

	private static function checkbox( $settings, $key, $label, $help = '' ) {
		printf(
			'<label><input type="checkbox" name="%1$s[%2$s]" value="1" %3$s> %4$s</label><br>%5$s',
			esc_attr( self::OPTION ),
			esc_attr( $key ),
			checked( ! empty( $settings[ $key ] ), true, false ),
			esc_html( $label ),
			'' !== $help ? '<p class="description">' . esc_html( $help ) . '</p>' : ''
		);
	}

	/** The rows of the "What is published" table. */
	public static function admin_rows() {
		$settings = self::settings();
		?>
		<tr><th scope="row"><?php esc_html_e( 'Markdown for AI', 'mentazia-geo' ); ?></th><td>
			<input type="hidden" name="<?php echo esc_attr( self::OPTION ); ?>[present]" value="1">
			<?php
			self::checkbox( $settings, 'enabled', __( 'Publish a Markdown version of each post and page (address followed by .md)', 'mentazia-geo' ), __( 'The same text without menus, scripts, ads or widgets: lighter for AI assistants. Announced in the page code and in llms.txt. Private and password-protected content is never served.', 'mentazia-geo' ) );
			self::checkbox( $settings, 'full', __( 'Also publish /llms-full.txt (main pages and latest posts in full, limited in size)', 'mentazia-geo' ) );
			self::checkbox( $settings, 'bots', __( 'Serve the Markdown version directly to AI answer crawlers (ChatGPT, Claude, Perplexity) at the page address', 'mentazia-geo' ) );
			?>
			<p class="description" style="color:#996800"><strong><?php esc_html_e( 'Warning:', 'mentazia-geo' ); ?></strong> <?php esc_html_e( 'keep this off unless you need it. The Markdown version must always say exactly what the page says: showing crawlers different content is cloaking, which Google penalizes. Googlebot and Bingbot always receive the normal page. If a page cache or CDN ignores the Vary header, check that visitors never receive the Markdown version.', 'mentazia-geo' ); ?></p>
		</td></tr>
		<?php
	}

	/** The latest measurement of HTML against Markdown, and its button. */
	public static function admin_measure() {
		$settings = self::settings();
		if ( empty( $settings['enabled'] ) ) {
			return;
		}
		$rows = get_option( self::MEASURE );
		?>
		<div class="card" style="max-width:860px;margin:16px 0">
			<h2><?php esc_html_e( 'Markdown version: weight saved', 'mentazia-geo' ); ?></h2>
			<p><?php esc_html_e( 'Compares the full HTML page with its Markdown version on your latest content. Tokens are estimated at about 4 characters each.', 'mentazia-geo' ); ?></p>
			<?php if ( is_array( $rows ) && ! empty( $rows['pages'] ) ) : ?>
				<table class="widefat striped">
					<thead><tr>
						<th scope="col"><?php esc_html_e( 'Page', 'mentazia-geo' ); ?></th>
						<th scope="col"><?php esc_html_e( 'HTML', 'mentazia-geo' ); ?></th>
						<th scope="col"><?php esc_html_e( 'Markdown', 'mentazia-geo' ); ?></th>
						<th scope="col"><?php esc_html_e( 'Saved', 'mentazia-geo' ); ?></th>
					</tr></thead>
					<tbody>
					<?php foreach ( $rows['pages'] as $row ) : ?>
						<tr>
							<td><a href="<?php echo esc_url( $row['md_url'] ); ?>" target="_blank" rel="noopener"><?php echo esc_html( $row['title'] ); ?></a></td>
							<td><?php echo null === $row['html_bytes'] ? esc_html__( 'Not reachable', 'mentazia-geo' ) : esc_html( size_format( $row['html_bytes'], 1 ) . ' · ~' . number_format_i18n( $row['html_tokens'] ) . ' tokens' ); ?></td>
							<td><?php echo esc_html( size_format( $row['md_bytes'], 1 ) . ' · ~' . number_format_i18n( $row['md_tokens'] ) . ' tokens' ); ?></td>
							<td><?php echo null === $row['html_bytes'] ? '—' : esc_html( $row['saved'] . ' %' ); ?></td>
						</tr>
					<?php endforeach; ?>
					</tbody>
				</table>
			<?php endif; ?>
			<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>" style="margin-top:12px">
				<input type="hidden" name="action" value="mentazia_geo_markdown_measure">
				<?php wp_nonce_field( 'mentazia_geo_markdown_measure' ); ?>
				<?php submit_button( __( 'Measure now', 'mentazia-geo' ), 'secondary', 'submit', false ); ?>
			</form>
		</div>
		<?php
	}

	/** Loads each of the latest pages as a visitor would, then compares it with its Markdown version. */
	public static function handle_measure() {
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_die( esc_html__( 'You are not allowed to do this.', 'mentazia-geo' ), 403 );
		}
		check_admin_referer( 'mentazia_geo_markdown_measure' );
		$pages = array();
		foreach ( array_slice( self::latest( 20 ), 0, self::MAX_PAGES ) as $post ) {
			$markdown = self::document( self::page( $post ) );
			$response = wp_remote_get(
				get_permalink( $post ),
				array(
					'timeout'     => 10,
					'redirection' => 2,
					'headers'     => array( 'Accept' => 'text/html' ),
				)
			);
			$html     = ! is_wp_error( $response ) && 200 === (int) wp_remote_retrieve_response_code( $response ) ? (string) wp_remote_retrieve_body( $response ) : null;
			$measure  = self::measure( null === $html ? '' : $html, $markdown );
			$pages[]  = array_merge(
				$measure,
				array(
					'title'      => self::plain( get_the_title( $post ) ),
					'md_url'     => self::markdown_url( get_permalink( $post ) ),
					'html_bytes' => null === $html ? null : $measure['html_bytes'],
				)
			);
		}
		update_option(
			self::MEASURE,
			array(
				'at'    => time(),
				'pages' => $pages,
			),
			false
		);
		wp_safe_redirect( admin_url( 'options-general.php?page=' . Mentazia_GEO_Admin::PAGE ) );
		exit;
	}
}
