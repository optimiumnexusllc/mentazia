<?php
/**
 * Builds what the plugin publishes: robots.txt rules for AI crawlers, the
 * llms.txt file and the Organization JSON-LD. Pure PHP with no WordPress calls,
 * so it is tested on its own, and every input from the Mentazia API passes
 * through a sanitizer here before it can reach a page.
 *
 * @package Mentazia_GEO
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Mentazia_GEO_Generator {

	/** Crawlers that read pages to answer a question right now: blocking them stops citations. */
	const ANSWER_CRAWLERS = array( 'OAI-SearchBot', 'ChatGPT-User', 'Claude-SearchBot', 'Claude-User', 'PerplexityBot', 'Perplexity-User' );

	/** Crawlers that collect pages to train future models. Opening them is the site owner's choice. */
	const TRAINING_CRAWLERS = array( 'GPTBot', 'ClaudeBot', 'Google-Extended', 'Applebot-Extended', 'meta-externalagent', 'CCBot' );

	/** The only directives a robots.txt fix may contain. */
	const ROBOTS_DIRECTIVE = '/^(user-agent|allow|disallow|sitemap|crawl-delay)\s*:\s*[^\r\n<>]*$/i';

	/**
	 * Rules naming each AI crawler, so they are explicitly allowed. A crawler that
	 * finds a group of its own ignores the "*" group, so WordPress's own private
	 * paths are repeated here.
	 *
	 * @param bool   $allow_training Whether training crawlers may read the site too.
	 * @param string $admin_path     The wp-admin path, e.g. "/wp-admin/".
	 * @param string $sitemap_url    The sitemap to announce, or "".
	 */
	public static function robots_rules( $allow_training, $admin_path = '/wp-admin/', $sitemap_url = '' ) {
		$lines   = array( '', '# Mentazia GEO: AI assistants may read and cite this site.' );
		$allowed = $allow_training ? array_merge( self::ANSWER_CRAWLERS, self::TRAINING_CRAWLERS ) : self::ANSWER_CRAWLERS;
		foreach ( $allowed as $agent ) {
			$lines[] = 'User-agent: ' . $agent;
		}
		$lines[] = 'Allow: /';
		$lines[] = 'Disallow: ' . $admin_path;
		$lines[] = 'Allow: ' . $admin_path . 'admin-ajax.php';
		if ( ! $allow_training ) {
			$lines[] = '';
			$lines[] = '# Training crawlers: kept out by the site owner\'s choice.';
			foreach ( self::TRAINING_CRAWLERS as $agent ) {
				$lines[] = 'User-agent: ' . $agent;
			}
			$lines[] = 'Disallow: /';
		}
		if ( '' !== $sitemap_url ) {
			$lines[] = '';
			$lines[] = 'Sitemap: ' . $sitemap_url;
		}
		return implode( "\n", $lines ) . "\n";
	}

	/**
	 * Keeps only robots.txt directives and comments from text received from the API.
	 *
	 * @param string $content Rules as received.
	 */
	public static function sanitize_robots( $content ) {
		$kept = array();
		foreach ( preg_split( '/\r\n|\r|\n/', (string) $content ) as $line ) {
			$line = trim( $line );
			if ( '' === $line ) {
				$kept[] = '';
			} elseif ( 0 === strpos( $line, '#' ) ) {
				$kept[] = '# ' . trim( preg_replace( '/[<>]/', '', substr( $line, 1 ) ) );
			} elseif ( preg_match( self::ROBOTS_DIRECTIVE, $line ) ) {
				$kept[] = $line;
			}
		}
		return trim( implode( "\n", $kept ) ) . "\n";
	}

	/**
	 * A Markdown line with no characters that could break the file's structure.
	 *
	 * @param string $text Any text.
	 */
	private static function plain( $text ) {
		$text = html_entity_decode( strip_tags( (string) $text ), ENT_QUOTES | ENT_HTML5, 'UTF-8' );
		$text = preg_replace( '/\s+/u', ' ', $text );
		return trim( str_replace( array( '[', ']', '(', ')' ), array( '', '', '', '' ), $text ) );
	}

	/**
	 * The llms.txt file (llmstxt.org): the site's name, what it is, then its main pages.
	 *
	 * @param array $site name, description, url, language, pages and posts (each: title, url, summary).
	 */
	public static function llms_txt( array $site ) {
		$name        = self::plain( isset( $site['name'] ) ? $site['name'] : '' );
		$description = self::plain( isset( $site['description'] ) ? $site['description'] : '' );
		$out         = array( '# ' . ( '' !== $name ? $name : 'Website' ), '' );
		if ( '' !== $description ) {
			$out[] = '> ' . $description;
			$out[] = '';
		}
		if ( ! empty( $site['url'] ) ) {
			$out[] = 'Website: ' . $site['url'];
			$out[] = '';
		}
		$sections = array(
			'pages' => 'Main pages',
			'posts' => 'Latest articles',
		);
		foreach ( $sections as $key => $title ) {
			if ( empty( $site[ $key ] ) || ! is_array( $site[ $key ] ) ) {
				continue;
			}
			$out[] = '## ' . $title;
			foreach ( $site[ $key ] as $item ) {
				$label = self::plain( isset( $item['title'] ) ? $item['title'] : '' );
				$url   = isset( $item['url'] ) ? (string) $item['url'] : '';
				if ( '' === $label || ! preg_match( '#^https?://[^\s()<>]+$#', $url ) ) {
					continue;
				}
				$summary = self::plain( isset( $item['summary'] ) ? $item['summary'] : '' );
				if ( strlen( $summary ) > 160 ) {
					$summary = rtrim( substr( $summary, 0, 157 ) ) . '...';
				}
				$out[] = '- [' . $label . '](' . $url . ')' . ( '' !== $summary ? ': ' . $summary : '' );
			}
			$out[] = '';
		}
		return implode( "\n", $out );
	}

	/**
	 * Cleans an llms.txt received from the API: plain text, no markup.
	 *
	 * @param string $content File as received.
	 */
	public static function sanitize_llms( $content ) {
		$content = strip_tags( (string) $content );
		return trim( str_replace( "\r\n", "\n", $content ) ) . "\n";
	}

	/**
	 * The Organization node for the homepage.
	 *
	 * @param array $org name, url, description, logo, email, same_as (list of profile URLs).
	 */
	public static function organization( array $org ) {
		$node = array(
			'@context' => 'https://schema.org',
			'@type'    => 'Organization',
			'name'     => self::plain( isset( $org['name'] ) ? $org['name'] : '' ),
			'url'      => isset( $org['url'] ) ? (string) $org['url'] : '',
		);
		if ( ! empty( $org['description'] ) ) {
			$node['description'] = self::plain( $org['description'] );
		}
		if ( ! empty( $org['logo'] ) ) {
			$node['logo'] = (string) $org['logo'];
		}
		if ( ! empty( $org['email'] ) ) {
			$node['email'] = (string) $org['email'];
		}
		$profiles = array();
		foreach ( isset( $org['same_as'] ) ? (array) $org['same_as'] : array() as $profile ) {
			$profile = trim( (string) $profile );
			if ( preg_match( '#^https://[^\s<>"]+$#', $profile ) ) {
				$profiles[] = $profile;
			}
		}
		if ( $profiles ) {
			$node['sameAs'] = array_values( array_unique( $profiles ) );
		}
		return $node;
	}

	/**
	 * Extracts the JSON-LD object from a snippet received from the API and checks
	 * it describes an organization. It is decoded and re-encoded, never echoed as
	 * received, so nothing but data can reach the page.
	 *
	 * @param string $snippet A <script type="application/ld+json"> block or bare JSON.
	 * @return array|null
	 */
	public static function parse_jsonld( $snippet ) {
		$snippet = (string) $snippet;
		if ( preg_match( '#<script[^>]*>(.*?)</script>#is', $snippet, $match ) ) {
			$snippet = $match[1];
		}
		$data = json_decode( trim( $snippet ), true );
		if ( ! is_array( $data ) ) {
			return null;
		}
		$types = isset( $data['@graph'] ) && is_array( $data['@graph'] )
			? array_map(
				function ( $node ) {
					return is_array( $node ) && isset( $node['@type'] ) ? $node['@type'] : null;
				},
				$data['@graph']
			)
			: array( isset( $data['@type'] ) ? $data['@type'] : null );
		$allowed = array( 'Organization', 'LocalBusiness', 'Corporation', 'WebSite', 'OnlineStore', 'ProfessionalService' );
		foreach ( $types as $type ) {
			if ( ! is_string( $type ) || ! in_array( $type, $allowed, true ) ) {
				return null;
			}
		}
		return $data;
	}

	/**
	 * The <script> block for a JSON-LD array, encoded so the data can never close the tag.
	 *
	 * @param array $data JSON-LD.
	 */
	public static function jsonld_script( array $data ) {
		$json = json_encode( $data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP );
		return '<script type="application/ld+json">' . $json . '</script>' . "\n";
	}
}
