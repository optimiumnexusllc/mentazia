<?php
/**
 * Tests for the Mentazia GEO plugin, run with plain PHP: php tests/run.php
 * WordPress functions are replaced by small in-memory stubs.
 */

define( 'ABSPATH', __DIR__ . '/fake-root/' );
define( 'HOUR_IN_SECONDS', 3600 );

$GLOBALS['options']    = array();
$GLOBALS['transients'] = array();
$GLOBALS['hooks']      = array();
$GLOBALS['http']       = null;
$GLOBALS['locale']     = 'en_US';
$GLOBALS['front']      = true;
$GLOBALS['seo_active'] = false;

class WP_Error {
	private $code;
	private $message;
	public function __construct( $code, $message ) {
		$this->code    = $code;
		$this->message = $message;
	}
	public function get_error_code() {
		return $this->code;
	}
	public function get_error_message() {
		return $this->message;
	}
}

function plugin_dir_path( $file ) {
	return dirname( $file ) . '/';
}
function plugin_basename( $file ) {
	return 'mentazia-geo/' . basename( $file );
}
function is_admin() {
	return false;
}
function register_activation_hook() {}
function register_deactivation_hook() {}
function add_filter( $hook, $callback ) {
	$GLOBALS['hooks'][ $hook ][] = $callback;
}
function add_action( $hook, $callback ) {
	$GLOBALS['hooks'][ $hook ][] = $callback;
}
function apply_filters( $hook, $value, ...$args ) {
	foreach ( isset( $GLOBALS['hooks'][ $hook ] ) ? $GLOBALS['hooks'][ $hook ] : array() as $callback ) {
		$value = call_user_func( $callback, $value, ...$args );
	}
	return $value;
}
function __( $text, $domain = 'default' ) {
	return apply_filters( 'gettext', $text, $text, $domain );
}
function get_locale() {
	return $GLOBALS['locale'];
}
function get_option( $name, $fallback = false ) {
	return array_key_exists( $name, $GLOBALS['options'] ) ? $GLOBALS['options'][ $name ] : $fallback;
}
function update_option( $name, $value ) {
	$GLOBALS['options'][ $name ] = $value;
	return true;
}
function delete_option( $name ) {
	unset( $GLOBALS['options'][ $name ] );
}
function get_transient( $name ) {
	return isset( $GLOBALS['transients'][ $name ] ) ? $GLOBALS['transients'][ $name ] : false;
}
function set_transient( $name, $value ) {
	$GLOBALS['transients'][ $name ] = $value;
}
function delete_transient( $name ) {
	unset( $GLOBALS['transients'][ $name ] );
}
function wp_parse_url( $url, $component = -1 ) {
	return parse_url( $url, $component );
}
function admin_url( $path = '' ) {
	return 'https://example.com/wp-admin/' . $path;
}
function home_url( $path = '' ) {
	return 'https://example.com' . $path;
}
function get_sitemap_url() {
	return 'https://example.com/wp-sitemap.xml';
}
function is_wp_error( $thing ) {
	return $thing instanceof WP_Error;
}
function wp_remote_get( $url, $args ) {
	$GLOBALS['last_request'] = array( $url, $args );
	return $GLOBALS['http'];
}
function wp_remote_retrieve_response_code( $response ) {
	return $response['code'];
}
function wp_remote_retrieve_body( $response ) {
	return $response['body'];
}
function is_front_page() {
	return $GLOBALS['front'];
}
function get_bloginfo( $what ) {
	return 'name' === $what ? 'Café <b>Lumière</b>' : 'Torréfacteur à Abidjan';
}
function get_theme_mod() {
	return 0;
}
function has_site_icon() {
	return true;
}
function get_site_icon_url() {
	return 'https://example.com/icon.png';
}

function esc_url_raw( $url, $protocols = null ) {
	$scheme = strtolower( (string) parse_url( $url, PHP_URL_SCHEME ) );
	return ( '' !== $url && in_array( $scheme, $protocols ? $protocols : array( 'http', 'https' ), true ) ) ? $url : '';
}
function sanitize_text_field( $text ) {
	return trim( strip_tags( (string) $text ) );
}
function add_settings_error( $setting, $code, $message ) {
	$GLOBALS['settings_errors'][] = $code;
}

$GLOBALS['is_home']    = true;
$GLOBALS['remote_posts'] = array();
function get_post_type_object( $type ) {
	return 'post' === $type || 'page' === $type ? (object) array( 'public' => true ) : (object) array( 'public' => false );
}
function wp_is_post_revision( $post ) {
	return ! empty( $post->is_revision );
}
function wp_is_post_autosave( $post ) {
	return false;
}
function get_permalink( $post ) {
	return 'https://example.com/' . ( is_object( $post ) ? $post->post_name : $post ) . '/';
}
function wp_next_scheduled( $hook ) {
	return false;
}
function wp_schedule_event( $timestamp, $recurrence, $hook ) {
	return true;
}
function wp_clear_scheduled_hook( $hook ) {
	return 0;
}
function wp_json_encode( $data ) {
	return json_encode( $data );
}
function wp_remote_post( $url, $args ) {
	$GLOBALS['remote_posts'][] = array( $url, $args );
	return array( 'code' => 202, 'body' => '' );
}
function is_home() {
	return $GLOBALS['is_home'];
}
function is_paged() {
	return false;
}
function esc_url( $url ) {
	return $url;
}
function esc_attr( $text ) {
	return htmlspecialchars( (string) $text, ENT_QUOTES, 'UTF-8' );
}

require __DIR__ . '/../mentazia-geo/mentazia-geo.php';
require_once __DIR__ . '/../mentazia-geo/includes/class-admin.php';

$failures = 0;
$count    = 0;
function check( $label, $condition ) {
	global $failures, $count;
	++$count;
	if ( ! $condition ) {
		++$failures;
		echo "FAIL: $label\n";
	}
}

// --- robots.txt ---------------------------------------------------------------
$rules = Mentazia_GEO_Generator::robots_rules( true, '/wp-admin/', 'https://example.com/wp-sitemap.xml' );
check( 'answer crawler allowed', false !== strpos( $rules, "User-agent: OAI-SearchBot\n" ) );
check( 'training crawler allowed when chosen', false !== strpos( $rules, "User-agent: GPTBot\n" ) );
check( 'admin stays closed for AI groups', false !== strpos( $rules, "Disallow: /wp-admin/\n" ) );
check( 'sitemap announced', false !== strpos( $rules, 'Sitemap: https://example.com/wp-sitemap.xml' ) );
$closed = Mentazia_GEO_Generator::robots_rules( false );
check( 'training crawlers blocked when refused', 1 === preg_match( "/User-agent: GPTBot\n(User-agent: [^\n]+\n)*Disallow: \/\n/", $closed ) );
check( 'answer crawlers still allowed', 1 === preg_match( "/User-agent: PerplexityBot\n(User-agent: [^\n]+\n)*Allow: \//", $closed ) );

$hostile = "User-agent: GPTBot\nAllow: /\n<script>alert(1)</script>\nSitemap: https://x.test/s.xml\nnoindex: yes\n# hi <b>\nDisallow: /a<b>";
$clean   = Mentazia_GEO_Generator::sanitize_robots( $hostile );
check( 'robots sanitizer drops markup lines', false === strpos( $clean, '<' ) );
check( 'robots sanitizer drops unknown directives', false === stripos( $clean, 'noindex' ) );
check( 'robots sanitizer keeps directives', false !== strpos( $clean, "User-agent: GPTBot\nAllow: /" ) && false !== strpos( $clean, 'Sitemap: https://x.test/s.xml' ) );

// The WordPress filter: appended once, the site's own sitemap line respected, private sites untouched.
$plugin = Mentazia_GEO_Plugin::instance();
$wp     = "User-agent: *\nDisallow: /wp-admin/\nAllow: /wp-admin/admin-ajax.php\n\nSitemap: https://example.com/wp-sitemap.xml\n";
$out    = $plugin->filter_robots( $wp, '1' );
check( 'filter appends AI rules', false !== strpos( $out, 'User-agent: ClaudeBot' ) );
check( 'filter does not repeat the sitemap', 1 === substr_count( $out, 'Sitemap:' ) );
update_option( 'blog_public', '0' );
check( 'private site untouched', $wp === $plugin->filter_robots( $wp, '0' ) );
update_option( 'blog_public', '1' );
update_option( 'mentazia_geo_settings', array( 'robots' => false ) );
check( 'robots option off', $wp === $plugin->filter_robots( $wp, '1' ) );
delete_option( 'mentazia_geo_settings' );

update_option( 'mentazia_geo_snapshot', array( 'robots' => "User-agent: OAI-SearchBot\nAllow: /\n\nUser-agent: Bingbot\nAllow: /\n" ) );
$synced = $plugin->filter_robots( $wp, '1' );
check( 'audit rules add only what is missing', false !== strpos( $synced, "# From your Mentazia audit\nUser-agent: Bingbot\nAllow: /\n" ) );
check( 'audit rules do not duplicate crawler groups', 1 === substr_count( $synced, 'User-agent: OAI-SearchBot' ) );
delete_option( 'mentazia_geo_snapshot' );

// --- llms.txt -----------------------------------------------------------------
$llms = Mentazia_GEO_Generator::llms_txt(
	array(
		'name'        => 'Café <b>Lumière</b>',
		'description' => 'Torréfacteur [artisanal] à Abidjan',
		'url'         => 'https://example.com/',
		'pages'       => array(
			array( 'title' => 'Nos cafés', 'url' => 'https://example.com/cafes/', 'summary' => str_repeat( 'arabica ', 40 ) ),
			array( 'title' => 'Piège', 'url' => 'javascript:alert(1)', 'summary' => '' ),
			array( 'title' => '', 'url' => 'https://example.com/vide/', 'summary' => '' ),
		),
		'posts'       => array(),
	)
);
check( 'llms title without markup', 0 === strpos( $llms, "# Café Lumière\n" ) );
check( 'llms description blockquote', false !== strpos( $llms, '> Torréfacteur artisanal à Abidjan' ) );
check( 'llms page link', false !== strpos( $llms, '- [Nos cafés](https://example.com/cafes/): arabica' ) );
check( 'llms summary shortened', false !== strpos( $llms, '...' ) );
check( 'llms drops non-http links', false === strpos( $llms, 'javascript' ) );
check( 'llms drops untitled entries', false === strpos( $llms, '/vide/' ) );
check( 'llms no empty section', false === strpos( $llms, 'Latest articles' ) );

check( 'llms path at root', Mentazia_GEO_Plugin::is_llms_request( '/llms.txt?x=1', '/' ) );
check( 'llms path in subdirectory', Mentazia_GEO_Plugin::is_llms_request( '/blog/llms.txt', '/blog/' ) );
check( 'other paths ignored', ! Mentazia_GEO_Plugin::is_llms_request( '/page/llms.txt', '/' ) );

// --- JSON-LD ------------------------------------------------------------------
$org = Mentazia_GEO_Generator::organization(
	array(
		'name'    => 'Acme',
		'url'     => 'https://example.com/',
		'same_as' => array( 'https://www.linkedin.com/company/acme', 'http://insecure.test', 'javascript:alert(1)', 'https://www.linkedin.com/company/acme', '' ),
	)
);
check( 'organization keeps only https profiles, once', array( 'https://www.linkedin.com/company/acme' ) === $org['sameAs'] );
$script = Mentazia_GEO_Generator::jsonld_script( array( 'name' => '</script><script>alert(1)</script>' ) );
check( 'json-ld cannot close its script tag', 1 === substr_count( $script, '</script>' ) );
check( 'json-ld still valid JSON', is_array( json_decode( substr( $script, strlen( '<script type="application/ld+json">' ), -strlen( "</script>\n" ) ), true ) ) );
check( 'json-ld parsed from a script block', is_array( Mentazia_GEO_Generator::parse_jsonld( "<script type=\"application/ld+json\">\n{\"@type\":\"Organization\",\"name\":\"A\"}\n</script>" ) ) );
check( 'json-ld of another type refused', null === Mentazia_GEO_Generator::parse_jsonld( '{"@type":"Product","name":"A"}' ) );
check( 'invalid json-ld refused', null === Mentazia_GEO_Generator::parse_jsonld( '<script>alert(1)</script>' ) );

ob_start();
$plugin->print_schema();
$head = ob_get_clean();
check( 'homepage gets organization data', false !== strpos( $head, '"@type":"Organization"' ) && false !== strpos( $head, '"name":"Café Lumière"' ) );
check( 'site icon used as logo', false !== strpos( $head, 'https://example.com/icon.png' ) );
$GLOBALS['front'] = false;
ob_start();
$plugin->print_schema();
check( 'other pages get nothing', '' === ob_get_clean() );
$GLOBALS['front'] = true;
define( 'WPSEO_VERSION', '23.0' );
ob_start();
$plugin->print_schema();
check( 'skipped when an SEO plugin is active', '' === ob_get_clean() );
update_option( 'mentazia_geo_settings', array( 'schema_force' => true ) );
ob_start();
$plugin->print_schema();
check( 'forced despite an SEO plugin', '' !== ob_get_clean() );
delete_option( 'mentazia_geo_settings' );

// --- Mentazia API -------------------------------------------------------------
check( 'api base default', Mentazia_GEO_Remote::DEFAULT_API === Mentazia_GEO_Remote::api_base( '' ) );
check( 'api base https kept', 'https://geo.agence.test' === Mentazia_GEO_Remote::api_base( 'https://geo.agence.test/' ) );
check( 'api base http refused', null === Mentazia_GEO_Remote::api_base( 'http://evil.test' ) );
check( 'api base with path refused', null === Mentazia_GEO_Remote::api_base( 'https://x.test/api?' ) );
check( 'api base localhost for development', 'http://localhost:3000' === Mentazia_GEO_Remote::api_base( 'http://localhost:3000' ) );

$body = json_encode(
	array(
		'brandId'   => 'b1',
		'website'   => 'https://example.com',
		'auditedAt' => '2026-11-29T10:00:00.000Z',
		'score'     => 140,
		'grade'     => 'B',
		'checks'    => array(
			array( 'id' => 'llms-txt', 'status' => 'fail' ),
			array( 'id' => '<script>', 'status' => 'pass' ),
			array( 'id' => 'https', 'status' => 'great' ),
		),
		'fixes'     => array(
			array( 'kind' => 'robots-txt', 'target' => '/robots.txt', 'language' => 'text', 'content' => "User-agent: GPTBot\nAllow: /\n<iframe>" ),
		),
	)
);
$GLOBALS['http'] = array( 'code' => 200, 'body' => $body );
$snap            = Mentazia_GEO_Remote::fetch( '', 'mtz_secret', 'b1' );
check( 'snapshot parsed', is_array( $snap ) && 'B' === $snap['grade'] );
check( 'score clamped', 100 === $snap['score'] );
check( 'only valid checks kept', array( 'llms-txt' => 'fail' ) === $snap['checks'] );
check( 'robots fix sanitized', "User-agent: GPTBot\nAllow: /\n" === $snap['robots'] );
check( 'request goes to the brand endpoint', 'https://app.mentazia.com/api/v1/brands/b1/site-fixes' === $GLOBALS['last_request'][0] );
check( 'bearer key sent', 'Bearer mtz_secret' === $GLOBALS['last_request'][1]['headers']['Authorization'] );

$GLOBALS['http'] = array( 'code' => 401, 'body' => '{}' );
check( 'refused key reported', 'mentazia_auth' === Mentazia_GEO_Remote::fetch( '', 'k', 'b1' )->get_error_code() );
$GLOBALS['http'] = array( 'code' => 404, 'body' => '{}' );
check( 'unknown brand reported', 'mentazia_brand' === Mentazia_GEO_Remote::fetch( '', 'k', 'b1' )->get_error_code() );
$GLOBALS['http'] = array( 'code' => 200, 'body' => '<html>' );
check( 'unexpected body reported', 'mentazia_format' === Mentazia_GEO_Remote::fetch( '', 'k', 'b1' )->get_error_code() );
$GLOBALS['http'] = new WP_Error( 'http_request_failed', 'timeout' );
check( 'network failure reported', 'mentazia_network' === Mentazia_GEO_Remote::fetch( '', 'k', 'b1' )->get_error_code() );
check( 'brand id with a slash refused', 'mentazia_settings' === Mentazia_GEO_Remote::fetch( '', 'k', '../users' )->get_error_code() );

// Daily sync stores the snapshot and remembers failures.
update_option( 'mentazia_geo_settings', array( 'api_key' => 'k', 'brand_id' => 'b1' ) );
$GLOBALS['http'] = array( 'code' => 200, 'body' => $body );
check( 'sync succeeds', true === Mentazia_GEO_Plugin::sync() );
check( 'snapshot stored', 'B' === get_option( 'mentazia_geo_snapshot' )['grade'] );
$GLOBALS['http'] = array( 'code' => 500, 'body' => '' );
check( 'sync failure returned', is_wp_error( Mentazia_GEO_Plugin::sync() ) );
check( 'last snapshot kept after a failure', 'B' === get_option( 'mentazia_geo_snapshot' )['grade'] );
check( 'failure remembered', is_string( get_option( 'mentazia_geo_last_error' ) ) );

// --- Settings form ------------------------------------------------------------
update_option( 'mentazia_geo_settings', array( 'api_key' => 'saved_key', 'brand_id' => 'b1' ) );
$saved = Mentazia_GEO_Admin::sanitize( array( 'robots' => '1', 'api_key' => '', 'brand_id' => 'b2', 'same_as' => "https://a.test/x\njavascript:alert(1)\nhttp://b.test" ) );
check( 'empty key keeps the saved one', 'saved_key' === $saved['api_key'] );
check( 'unchecked boxes are off', false === $saved['llms'] && true === $saved['robots'] );
check( 'profiles keep https only', 'https://a.test/x' === $saved['same_as'] );
check( 'default api base stored empty', '' === Mentazia_GEO_Admin::sanitize( array( 'api_base' => 'https://app.mentazia.com/' ) )['api_base'] );
$bad = Mentazia_GEO_Admin::sanitize( array( 'api_base' => 'http://evil.test', 'brand_id' => '../x' ) );
check( 'bad address refused with an error', in_array( 'api_base', $GLOBALS['settings_errors'], true ) );
check( 'bad brand id keeps the previous one', 'b1' === $bad['brand_id'] );
update_option( 'mentazia_geo_snapshot', array( 'grade' => 'B' ) );
$gone = Mentazia_GEO_Admin::sanitize( array( 'forget_key' => '1', 'brand_id' => 'b1' ) );
check( 'disconnect deletes the key', '' === $gone['api_key'] );
check( 'disconnect deletes the snapshot', false === get_option( 'mentazia_geo_snapshot' ) );

// --- IndexNow ---------------------------------------------------------------
delete_option( 'mentazia_geo_settings' );
$key = Mentazia_GEO_IndexNow::key();
check( 'key is 32 hex characters', 1 === preg_match( '/^[0-9a-f]{32}$/', $key ) );
check( 'key is kept', $key === Mentazia_GEO_IndexNow::key() );
check( 'invalid stored key replaced', ( update_option( 'mentazia_geo_indexnow_key', 'bad key!' ) || true ) && Mentazia_GEO_IndexNow::valid_key( Mentazia_GEO_IndexNow::key() ) );
$key = Mentazia_GEO_IndexNow::key();
check( 'key file path at root', Mentazia_GEO_IndexNow::is_key_request( '/' . $key . '.txt', '/', $key ) );
check( 'key file path in subdirectory', Mentazia_GEO_IndexNow::is_key_request( '/blog/' . $key . '.txt?x', '/blog/', $key ) );
check( 'other txt ignored', ! Mentazia_GEO_IndexNow::is_key_request( '/other.txt', '/', $key ) );

$payload = Mentazia_GEO_IndexNow::payload( array( 'https://example.com/a/', 'https://example.com/a/', 'https://evil.test/x', 'javascript:alert(1)' ), 'https://example.com/', $key );
check( 'payload keeps own host once', array( 'https://example.com/a/' ) === $payload['urlList'] );
check( 'payload names host and key file', 'example.com' === $payload['host'] && 'https://example.com/' . $key . '.txt' === $payload['keyLocation'] );
check( 'nothing to send gives no payload', null === Mentazia_GEO_IndexNow::payload( array( 'https://evil.test/' ), 'https://example.com/', $key ) );

$indexnow = Mentazia_GEO_IndexNow::instance();
$post     = (object) array( 'post_type' => 'post', 'post_name' => 'nouvel-article' );
$indexnow->on_status_change( 'publish', 'draft', $post );
$indexnow->on_status_change( 'publish', 'publish', (object) array( 'post_type' => 'page', 'post_name' => 'tarifs' ) );
$indexnow->on_status_change( 'trash', 'publish', (object) array( 'post_type' => 'post', 'post_name' => 'retire' ) );
$indexnow->on_status_change( 'draft', 'draft', (object) array( 'post_type' => 'post', 'post_name' => 'brouillon' ) );
$indexnow->on_status_change( 'publish', 'draft', (object) array( 'post_type' => 'secret', 'post_name' => 'interne' ) );
$indexnow->on_status_change( 'publish', 'publish', (object) array( 'post_type' => 'post', 'post_name' => 'rev', 'is_revision' => true ) );
$indexnow->flush();
check( 'one submission per request', 1 === count( $GLOBALS['remote_posts'] ) );
$sent = json_decode( $GLOBALS['remote_posts'][0][1]['body'], true );
check( 'published, updated and removed pages are sent', array( 'https://example.com/nouvel-article/', 'https://example.com/tarifs/', 'https://example.com/retire/' ) === $sent['urlList'] );
check( 'sent without blocking the editor', false === $GLOBALS['remote_posts'][0][1]['blocking'] );
check( 'sent to the IndexNow API', 'https://api.indexnow.org/indexnow' === $GLOBALS['remote_posts'][0][0] );
$indexnow->flush();
check( 'queue emptied after sending', 1 === count( $GLOBALS['remote_posts'] ) );

update_option( 'mentazia_geo_settings', array( 'indexnow' => false ) );
$indexnow->on_status_change( 'publish', 'draft', $post );
$indexnow->flush();
check( 'nothing sent when turned off', 1 === count( $GLOBALS['remote_posts'] ) );
update_option( 'blog_public', '0' );
delete_option( 'mentazia_geo_settings' );
$indexnow->on_status_change( 'publish', 'draft', $post );
$indexnow->flush();
check( 'nothing sent for a private site', 1 === count( $GLOBALS['remote_posts'] ) );
update_option( 'blog_public', '1' );
check( 'admin explains 403', false !== strpos( Mentazia_GEO_Admin::indexnow_status_text( 403 ), 'key file' ) );

// --- Canonical on a blog homepage -----------------------------------------------
ob_start();
$plugin->print_canonical();
check( 'seo plugin present: no canonical', '' === ob_get_clean() );

// --- Site verification -----------------------------------------------------------
$code = '0123456789abcdef0123456789abcdef';
check( 'verification from the code', $code === Mentazia_GEO_Plugin::verification_token( " $code " ) );
check( 'verification from the meta tag', $code === Mentazia_GEO_Plugin::verification_token( '<meta name="mentazia-site-verification" content="' . strtoupper( $code ) . '">' ) );
check( 'verification from the DNS value', $code === Mentazia_GEO_Plugin::verification_token( "mentazia-site-verification=$code" ) );
check( 'verification refuses other text', null === Mentazia_GEO_Plugin::verification_token( '"><script>alert(1)</script>' ) );
check( 'verification empty when cleared', '' === Mentazia_GEO_Plugin::verification_token( '' ) );
$saved = Mentazia_GEO_Admin::sanitize( array( 'site_verification' => '<meta name="mentazia-site-verification" content="' . $code . '" />' ) );
check( 'verification saved from a pasted tag', $code === $saved['site_verification'] );
update_option( 'mentazia_geo_settings', array( 'site_verification' => $code ) );
$kept = Mentazia_GEO_Admin::sanitize( array( 'site_verification' => 'not a code' ) );
check( 'invalid verification keeps the saved one', $code === $kept['site_verification'] );
ob_start();
$plugin->print_verification();
check( 'verification meta on the homepage', '<meta name="mentazia-site-verification" content="' . $code . '">' . "\n" === ob_get_clean() );
$GLOBALS['front'] = false;
ob_start();
$plugin->print_verification();
check( 'no verification meta elsewhere', '' === ob_get_clean() );
$GLOBALS['front'] = true;
delete_option( 'mentazia_geo_settings' );
ob_start();
$plugin->print_verification();
check( 'no verification meta without a code', '' === ob_get_clean() );

// --- French -------------------------------------------------------------------
$GLOBALS['locale'] = 'fr_CA';
check( 'french strings for fr_*', 'Synchroniser maintenant' === __( 'Synchronize now', 'mentazia-geo' ) );
check( 'other domains untouched', 'Synchronize now' === __( 'Synchronize now', 'default' ) );
$GLOBALS['locale'] = 'de_DE';
check( 'english elsewhere', 'Synchronize now' === __( 'Synchronize now', 'mentazia-geo' ) );

require __DIR__ . '/markdown.php';
require __DIR__ . '/apply.php';
require __DIR__ . '/orders.php';

echo "$count checks, $failures failed\n";
exit( $failures > 0 ? 1 : 0 );
