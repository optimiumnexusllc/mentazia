<?php
/**
 * Markdown for AI: included by run.php, which provides check() and the WordPress stubs.
 */

$GLOBALS['posts'] = array();
$GLOBALS['meta']  = array();
function get_post( $id ) {
	return isset( $GLOBALS['posts'][ $id ] ) ? $GLOBALS['posts'][ $id ] : null;
}
function url_to_postid( $url ) {
	foreach ( $GLOBALS['posts'] as $id => $post ) {
		if ( rtrim( get_permalink( $post ), '/' ) === rtrim( $url, '/' ) ) {
			return $id;
		}
	}
	return 0;
}
function is_post_type_viewable( $type ) {
	return in_array( $type, array( 'post', 'page' ), true );
}
function get_post_meta( $id, $key ) {
	return isset( $GLOBALS['meta'][ $id ][ $key ] ) ? $GLOBALS['meta'][ $id ][ $key ] : '';
}
function md_post( $id, $name, $overrides = array() ) {
	$GLOBALS['posts'][ $id ] = (object) array_merge(
		array(
			'ID'            => $id,
			'post_name'     => $name,
			'post_type'     => 'post',
			'post_status'   => 'publish',
			'post_password' => '',
		),
		$overrides
	);
	return $GLOBALS['posts'][ $id ];
}

// --- HTML to Markdown -----------------------------------------------------------
$article = <<<'HTML'
<nav class="menu"><a href="/">Accueil</a></nav>
<script>track()</script><style>.x{}</style>
<h1>Le café de spécialité</h1>
<p>Un <strong>guide</strong> pour <em>bien choisir</em> son <a href="/cafes/">café</a> et <a href="javascript:alert(1)">piège</a>.</p>
<ins class="adsbygoogle"></ins>
<div class="sharedaddy"><a href="https://facebook.com/share">Partager</a></div>
<div class="widget"><p>Inscrivez-vous</p></div>
<h2>Prix</h2>
<table><thead><tr><th>Origine</th><th>Prix</th></tr></thead><tbody><tr><td>Éthiopie | Yirgacheffe</td><td>12 €</td></tr><tr><td>Brésil</td></tr></tbody></table>
<ul><li>Mouture <b>fine</b><ul><li>Espresso</li></ul></li><li>Mouture grossière</li></ul>
<ol><li>Peser</li><li>Verser</li></ol>
<blockquote><p>Le café est une boisson.</p></blockquote>
<pre><code>temp = 93</code></pre>
<img src="/photo.jpg" alt="Une tasse"><img src="/deco.png" alt="">
<div class="schema-faq"><div class="schema-faq-section"><strong class="schema-faq-question">Quelle eau utiliser ?</strong> <p class="schema-faq-answer">Une eau peu minéralisée.</p></div></div>
<details><summary>Combien de temps ?</summary><p>Quatre minutes.</p></details>
<form><input name="q"><button>Chercher</button></form>
HTML;
$md = Mentazia_GEO_Markdown::html_to_markdown( $article, 'https://example.com/guide/' );
check( 'markdown drops menus, scripts, styles, forms', false === strpos( $md, 'Accueil' ) && false === strpos( $md, 'track' ) && false === strpos( $md, '.x{' ) && false === strpos( $md, 'Chercher' ) );
check( 'markdown drops ads, share buttons and widgets', false === strpos( $md, 'Partager' ) && false === strpos( $md, 'Inscrivez' ) );
check( 'content h1 becomes a level-2 heading', false !== strpos( $md, "## Le café de spécialité\n" ) );
check( 'inline formatting kept', false !== strpos( $md, 'Un **guide** pour *bien choisir* son' ) );
check( 'relative links made absolute', false !== strpos( $md, '[café](https://example.com/cafes/)' ) );
check( 'javascript links reduced to text', false === strpos( $md, 'javascript' ) && false !== strpos( $md, 'et piège.' ) );
check( 'tables become pipe tables', false !== strpos( $md, "| Origine | Prix |\n| --- | --- |\n| Éthiopie \\| Yirgacheffe | 12 € |\n| Brésil |  |" ) );
check( 'nested lists indented', false !== strpos( $md, "- Mouture **fine**\n  - Espresso\n- Mouture grossière" ) );
check( 'ordered lists numbered', false !== strpos( $md, "1. Peser\n2. Verser" ) );
check( 'quotes kept', false !== strpos( $md, '> Le café est une boisson.' ) );
check( 'code blocks fenced', false !== strpos( $md, "```\ntemp = 93\n```" ) );
check( 'images with alt text kept, decorative ones dropped', false !== strpos( $md, '![Une tasse](https://example.com/photo.jpg)' ) && false === strpos( $md, 'deco.png' ) );
check( 'faq questions become headings', false !== strpos( $md, "### Quelle eau utiliser ?\n\nUne eau peu minéralisée." ) );
check( 'details become question and answer', false !== strpos( $md, "### Combien de temps ?\n\nQuatre minutes." ) );
check( 'no runs of blank lines', false === strpos( $md, "\n\n\n" ) );
check( 'empty content gives empty markdown', '' === Mentazia_GEO_Markdown::html_to_markdown( '  ' ) );

$doc = Mentazia_GEO_Markdown::document(
	array(
		'title'     => 'Le café &amp; <b>vous</b>',
		'url'       => 'https://example.com/guide/',
		'excerpt'   => '<p>Tout pour   bien commencer.</p>',
		'author'    => 'Awa "K" Diallo',
		'published' => '2026-11-01T08:00:00+00:00',
		'modified'  => '2026-12-01T08:00:00+00:00',
		'language'  => 'fr-FR',
		'content'   => '<p>Bonjour.</p>',
	)
);
check( 'document front matter is quoted', 0 === strpos( $doc, "---\ntitle: \"Le café & vous\"\nurl: \"https://example.com/guide/\"\nauthor: \"Awa \\\"K\\\" Diallo\"\n" ) );
check( 'document gives the update date and language', false !== strpos( $doc, "updated: \"2026-12-01T08:00:00+00:00\"\nlanguage: \"fr-FR\"\n---" ) );
check( 'document title, standfirst and body', false !== strpos( $doc, "# Le café & vous\n\n> Tout pour bien commencer.\n\nBonjour.\n" ) );

// --- Addresses and negotiation ------------------------------------------------------
check( 'md url of a post', 'https://example.com/blog/guide.md' === Mentazia_GEO_Markdown::markdown_url( 'https://example.com/blog/guide/' ) );
check( 'md url of the homepage', 'https://example.com/index.md' === Mentazia_GEO_Markdown::markdown_url( 'https://example.com/' ) );
check( 'md url with plain permalinks', 'https://example.com/?p=12&format=md' === Mentazia_GEO_Markdown::markdown_url( 'https://example.com/?p=12' ) );
check( 'md path at root', '/guide/' === Mentazia_GEO_Markdown::md_request_path( '/guide.md?x=1', '/' ) );
check( 'md path in subdirectory', '/2026/guide/' === Mentazia_GEO_Markdown::md_request_path( '/blog/2026/guide.md', '/blog/' ) );
check( 'md path of the homepage', '/' === Mentazia_GEO_Markdown::md_request_path( '/blog/index.md', '/blog/' ) );
check( 'other paths ignored', null === Mentazia_GEO_Markdown::md_request_path( '/guide/', '/' ) && null === Mentazia_GEO_Markdown::md_request_path( '/other/guide.md', '/blog/' ) && null === Mentazia_GEO_Markdown::md_request_path( '/.md', '/' ) );

$chrome = 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,*/*;q=0.8';
check( 'browsers get html', ! Mentazia_GEO_Markdown::prefers_markdown( $chrome ) );
check( 'markdown asked explicitly', Mentazia_GEO_Markdown::prefers_markdown( 'text/markdown' ) && Mentazia_GEO_Markdown::prefers_markdown( 'text/markdown, text/html;q=0.5' ) );
check( 'html preferred over markdown', ! Mentazia_GEO_Markdown::prefers_markdown( 'text/html, text/markdown;q=0.5' ) );
check( 'markdown refused with q=0', ! Mentazia_GEO_Markdown::prefers_markdown( 'text/markdown;q=0' ) );

$oai    = 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot';
$google = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
check( 'answer crawlers recognized', Mentazia_GEO_Markdown::is_answer_bot( $oai ) && Mentazia_GEO_Markdown::is_answer_bot( 'Mozilla/5.0 (compatible; Perplexity-User/1.0)' ) && Mentazia_GEO_Markdown::is_answer_bot( 'Claude-User/1.0' ) );
check( 'search engines never treated as answer crawlers', ! Mentazia_GEO_Markdown::is_answer_bot( $google ) && ! Mentazia_GEO_Markdown::is_answer_bot( 'Mozilla/5.0 (compatible; bingbot/2.0) ChatGPT-User' ) );
check( 'training crawlers not served', ! Mentazia_GEO_Markdown::is_answer_bot( 'GPTBot/1.1' ) );

$on   = Mentazia_GEO_Markdown::defaults();
$bots = array_merge( $on, array( 'bots' => true ) );
check( 'bots option off by default', false === $on['bots'] );
check( 'format=md served', 'format' === Mentazia_GEO_Markdown::wants_markdown( array( 'format' => 'md' ), $on ) );
check( 'accept negotiation served', 'accept' === Mentazia_GEO_Markdown::wants_markdown( array( 'accept' => 'text/markdown' ), $on ) );
check( 'answer crawler gets html while the option is off', '' === Mentazia_GEO_Markdown::wants_markdown( array( 'accept' => $chrome, 'user_agent' => $oai ), $on ) );
check( 'answer crawler gets markdown when allowed', 'bot' === Mentazia_GEO_Markdown::wants_markdown( array( 'accept' => $chrome, 'user_agent' => $oai ), $bots ) );
check( 'googlebot gets html even when allowed', '' === Mentazia_GEO_Markdown::wants_markdown( array( 'accept' => $chrome, 'user_agent' => $google ), $bots ) );
check( 'nothing when turned off', '' === Mentazia_GEO_Markdown::wants_markdown( array( 'format' => 'md' ), array( 'enabled' => false ) ) );

$headers = Mentazia_GEO_Markdown::headers( 'https://example.com/guide/', 1764576000, true, true );
check( 'canonical link header', '<https://example.com/guide/>; rel="canonical"' === $headers['Link'] );
check( 'vary on accept and user agent', 'Accept, User-Agent' === $headers['Vary'] );
check( 'negotiated answers stay out of shared caches', 0 === strpos( $headers['Cache-Control'], 'private' ) );
check( 'markdown content type with nosniff', 0 === strpos( $headers['Content-Type'], 'text/markdown' ) && 'nosniff' === $headers['X-Content-Type-Options'] );
check( 'last-modified in http date format', 'Mon, 01 Dec 2025 08:00:00 GMT' === $headers['Last-Modified'] );
check( '.md address may be cached publicly', 0 === strpos( Mentazia_GEO_Markdown::headers( 'https://example.com/', 0, false, false )['Cache-Control'], 'public' ) );
check( 'nothing a signed-in user gets is cached', 'private, no-store' === Mentazia_GEO_Markdown::headers( 'https://example.com/', 0, false, false, true )['Cache-Control'] );
check( 'llms-full not cached for a signed-in user', 'private, no-store' === Mentazia_GEO_Markdown::cache_control( 'public, max-age=3600', true ) );

// --- What may be served -------------------------------------------------------------
$public    = md_post( 1, 'guide' );
$draft     = md_post( 2, 'brouillon', array( 'post_status' => 'draft' ) );
$private   = md_post( 3, 'interne', array( 'post_status' => 'private' ) );
$protected = md_post( 4, 'membres', array( 'post_password' => 'secret' ) );
$hidden    = md_post( 5, 'cache-yoast' );
$hidden2   = md_post( 6, 'cache-rankmath' );
$product   = md_post( 7, 'produit', array( 'post_type' => 'secret_type' ) );
$GLOBALS['meta'][5]['_yoast_wpseo_meta-robots-noindex'] = '1';
$GLOBALS['meta'][6]['rank_math_robots']                 = array( 'noindex', 'nofollow' );
check( 'published post served', Mentazia_GEO_Markdown::servable( $public ) );
check( 'drafts, private and protected posts never served', ! Mentazia_GEO_Markdown::servable( $draft ) && ! Mentazia_GEO_Markdown::servable( $private ) && ! Mentazia_GEO_Markdown::servable( $protected ) );
check( 'noindex from yoast or rank math respected', ! Mentazia_GEO_Markdown::servable( $hidden ) && ! Mentazia_GEO_Markdown::servable( $hidden2 ) );
check( 'other post types not served', ! Mentazia_GEO_Markdown::servable( $product ) && ! Mentazia_GEO_Markdown::servable( null ) );

// llms.txt links to the Markdown version when it exists.
$summary = Mentazia_GEO_Markdown::llms_links(
	array(
		'name'  => 'Café',
		'url'   => 'https://example.com/',
		'pages' => array(),
		'posts' => array(
			array( 'title' => 'Guide', 'url' => 'https://example.com/guide/', 'summary' => '' ),
			array( 'title' => 'Caché', 'url' => 'https://example.com/cache-yoast/', 'summary' => '' ),
		),
	)
);
$llms    = Mentazia_GEO_Generator::llms_txt( $summary );
check( 'llms.txt links to the markdown version', false !== strpos( $llms, '- [Guide](https://example.com/guide.md)' ) );
check( 'llms.txt keeps the page address when no markdown is served', false !== strpos( $llms, '- [Caché](https://example.com/cache-yoast/)' ) );
check( 'site summary passes through the filter', 1 === count( array_filter( $GLOBALS['hooks']['mentazia_geo_site_summary'], 'is_array' ) ) );
update_option( 'mentazia_geo_markdown', array( 'enabled' => false ) );
check( 'llms.txt untouched when turned off', $summary['posts'][0]['url'] !== Mentazia_GEO_Markdown::llms_links( array( 'posts' => array( array( 'url' => 'https://example.com/guide/' ) ) ) )['posts'][0]['url'] );
delete_option( 'mentazia_geo_markdown' );
update_option( 'blog_public', '0' );
check( 'private site: llms links untouched', 'https://example.com/guide/' === Mentazia_GEO_Markdown::llms_links( array( 'posts' => array( array( 'url' => 'https://example.com/guide/' ) ) ) )['posts'][0]['url'] );
update_option( 'blog_public', '1' );

// --- Built as an anonymous visitor -------------------------------------------------
$GLOBALS['current_user'] = 7;
function get_current_user_id() {
	return $GLOBALS['current_user'];
}
function wp_set_current_user( $id ) {
	$GLOBALS['current_user'] = (int) $id;
}
function setup_postdata( $post ) {}
function get_the_title( $post ) {
	return 'Réservé';
}
function has_excerpt( $post ) {
	return false;
}
function get_the_author_meta( $field, $author ) {
	return 'Awa';
}
function get_post_time( $format, $gmt, $post ) {
	return '2026-12-01T08:00:00+00:00';
}
function get_post_modified_time( $format, $gmt, $post ) {
	return '2026-12-01T08:00:00+00:00';
}
add_filter(
	'the_content',
	function ( $content ) {
		return $content . ( get_current_user_id() ? '<p>Réservé aux membres.</p>' : '' );
	}
);
$members = Mentazia_GEO_Markdown::page( md_post( 20, 'club', array( 'post_content' => '<p>Bienvenue.</p>', 'post_author' => 1 ) ) );
check( 'page content rendered as an anonymous visitor', false !== strpos( $members['content'], 'Bienvenue.' ) && false === strpos( $members['content'], 'membres' ) );
check( 'signed-in user restored after rendering', 7 === get_current_user_id() );
try {
	Mentazia_GEO_Markdown::as_visitor(
		function () {
			throw new RuntimeException( 'boom' );
		}
	);
} catch ( RuntimeException $e ) {
	unset( $e );
}
check( 'signed-in user restored even when rendering fails', 7 === get_current_user_id() );

// --- llms-full.txt and measurement ----------------------------------------------------
$page  = array(
	'title'   => 'Guide',
	'url'     => 'https://example.com/guide/',
	'content' => '<p>' . str_repeat( 'café ', 200 ) . '</p>',
);
$full  = Mentazia_GEO_Markdown::llms_full( array( 'name' => 'Café', 'description' => 'Torréfacteur' ), array( $page, $page, $page ), 3000 );
check( 'llms-full starts with the site summary', 0 === strpos( $full, "# Café\n\n> Torréfacteur\n" ) );
check( 'llms-full gives each page with its source', false !== strpos( $full, "# Guide\n\nSource: https://example.com/guide/\n" ) );
check( 'llms-full stays under its cap', strlen( $full ) <= 3000 + 100 && 2 === substr_count( $full, '# Guide' ) );
check( 'llms-full says what was left out', false !== strpos( $full, '1 more page(s) left out' ) );

$html    = '<html><head><script>' . str_repeat( 'x', 3000 ) . '</script></head><body><nav>menu</nav><p>Bonjour.</p></body></html>';
$measure = Mentazia_GEO_Markdown::measure( $html, "# Bonjour\n" );
check( 'measure counts bytes', strlen( $html ) === $measure['html_bytes'] && 10 === $measure['md_bytes'] );
check( 'measure estimates tokens', (int) ceil( strlen( $html ) / 4 ) === $measure['html_tokens'] && 3 === $measure['md_tokens'] );
check( 'measure gives the share saved', $measure['saved'] > 95 );

// --- Settings -------------------------------------------------------------------------
set_transient( 'mentazia_geo_llms', 'old' );
$saved = Mentazia_GEO_Markdown::sanitize( array( 'enabled' => '1', 'present' => '1' ) );
check( 'markdown settings: unchecked boxes are off', array( 'enabled' => true, 'bots' => false, 'full' => false ) === $saved );
check( 'markdown settings: llms.txt rebuilt', false === get_transient( 'mentazia_geo_llms' ) );
check( 'markdown settings: nothing submitted turns everything off', array( 'enabled' => false, 'bots' => false, 'full' => false ) === Mentazia_GEO_Markdown::sanitize( null ) );
