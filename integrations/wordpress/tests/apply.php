<?php
/**
 * Changes applied from Mentazia: included by run.php, after markdown.php, which
 * provide check(), posts, post meta and the other WordPress stubs.
 */

$GLOBALS['singular']     = false;
$GLOBALS['queried']      = 0;
$GLOBALS['can_edit']     = false;
$GLOBALS['inserted']     = array();
$GLOBALS['trashed']      = array();
$GLOBALS['seo_override'] = null;
$GLOBALS['wp_routes']    = array();

function wp_strip_all_tags( $text ) {
	return trim( strip_tags( preg_replace( '#<(script|style)[^>]*>.*?</\1>#is', '', (string) $text ) ) );
}
function sanitize_title( $text ) {
	return strtolower( trim( preg_replace( '/[^A-Za-z0-9]+/', '-', (string) $text ), '-' ) );
}
function sanitize_textarea_field( $text ) {
	return trim( strip_tags( (string) $text ) );
}
function wp_kses_post( $html ) {
	$html = preg_replace( '#<(script|style|iframe)[^>]*>.*?</\1>#is', '', (string) $html );
	return preg_replace( '/\son\w+="[^"]*"/i', '', $html );
}
function wp_list_pluck( $list, $field ) {
	return array_map(
		function ( $item ) use ( $field ) {
			return is_array( $item ) ? $item[ $field ] : $item->$field;
		},
		(array) $list
	);
}
function untrailingslashit( $text ) {
	return rtrim( (string) $text, '/\\' );
}
function update_post_meta( $id, $key, $value ) {
	$GLOBALS['meta'][ $id ][ $key ] = $value;
	return true;
}
function delete_post_meta( $id, $key ) {
	unset( $GLOBALS['meta'][ $id ][ $key ] );
	return true;
}
function metadata_exists( $type, $id, $key ) {
	return isset( $GLOBALS['meta'][ $id ] ) && array_key_exists( $key, $GLOBALS['meta'][ $id ] );
}
function wp_insert_post( $post ) {
	$id                          = 900 + count( $GLOBALS['inserted'] );
	$GLOBALS['inserted'][ $id ]  = $post;
	md_post( $id, $post['post_name'], array( 'post_type' => $post['post_type'], 'post_status' => $post['post_status'], 'post_content' => $post['post_content'] ) );
	return $id;
}
function wp_trash_post( $id ) {
	$GLOBALS['trashed'][] = $id;
}
function is_singular() {
	return $GLOBALS['singular'];
}
function get_queried_object_id() {
	return $GLOBALS['queried'];
}
function get_the_ID() {
	return $GLOBALS['queried'];
}
function in_the_loop() {
	return true;
}
function is_main_query() {
	return true;
}
function current_user_can() {
	return $GLOBALS['can_edit'];
}
function esc_html( $text ) {
	return htmlspecialchars( (string) $text, ENT_QUOTES, 'UTF-8' );
}
function esc_html__( $text ) {
	return esc_html( $text );
}
function get_posts() {
	return array();
}
function register_rest_route( $namespace, $route, $args ) {
	$GLOBALS['wp_routes'][] = $namespace . $route;
}

add_filter(
	'mentazia_geo_seo_plugin',
	function ( $found ) {
		return null === $GLOBALS['seo_override'] ? $found : $GLOBALS['seo_override'];
	}
);

class Mentazia_Test_Request {
	public $route;
	public $body;
	public $headers;
	public function __construct( $route, $body, $headers ) {
		$this->route   = $route;
		$this->body    = $body;
		$this->headers = $headers;
	}
	public function get_route() {
		return $this->route;
	}
	public function get_method() {
		return 'POST';
	}
	public function get_body() {
		return $this->body;
	}
	public function get_header( $name ) {
		return isset( $this->headers[ $name ] ) ? $this->headers[ $name ] : null;
	}
	public function get_json_params() {
		return json_decode( $this->body, true );
	}
}

class Mentazia_Test_Response {
	private $data;
	private $status;
	public function __construct( $data, $status ) {
		$this->data   = $data;
		$this->status = $status;
	}
	public function get_data() {
		return $this->data;
	}
	public function get_status() {
		return $this->status;
	}
}

$secret = str_repeat( 'Ab3_', 10 ) . 'xyz';
$now    = 1765627200;

/** A request signed as Mentazia signs it (packages/lib/src/apply/signature.ts). */
function signed( $route, $payload, $secret, $now, $nonce = null ) {
	$body  = json_encode( $payload );
	$nonce = null === $nonce ? bin2hex( random_bytes( 16 ) ) : $nonce;
	$path  = '/mentazia-geo/v1/' . $route;
	$sig   = hash_hmac( 'sha256', "v1\n$now\n$nonce\nPOST\n$path\n" . hash( 'sha256', $body ), $secret );
	return new Mentazia_Test_Request(
		$path,
		$body,
		array(
			'x_mentazia_timestamp' => (string) $now,
			'x_mentazia_nonce'     => $nonce,
			'x_mentazia_signature' => $sig,
		)
	);
}

function apply_ok( $kind, $data, $mode = 'draft', $id = null ) {
	$id = null === $id ? 'chg-' . $kind . '-0001' : $id;
	return Mentazia_GEO_Apply::apply_change( $id, $kind, $mode, $data );
}

// --- Pairing ----------------------------------------------------------------------
check( 'connection code gives the secret', $secret === Mentazia_GEO_Apply::secret_from_code( ' mzwp1_' . $secret . ' ' ) );
check( 'malformed connection code refused', null === Mentazia_GEO_Apply::secret_from_code( 'mzwp1_short' ) && null === Mentazia_GEO_Apply::secret_from_code( $secret ) );
Mentazia_GEO_Admin::sanitize( array( 'apply_code' => 'mzwp1_' . $secret ) );
check( 'pasted code saved apart from the settings', $secret === get_option( Mentazia_GEO_Apply::SECRET ) && ! isset( get_option( 'mentazia_geo_settings', array() )['apply_code'] ) );
$GLOBALS['settings_errors'] = array();
Mentazia_GEO_Admin::sanitize( array( 'apply_code' => 'mzwp1_<script>' ) );
check( 'invalid code reported and the saved one kept', in_array( 'apply_code', $GLOBALS['settings_errors'], true ) && $secret === get_option( Mentazia_GEO_Apply::SECRET ) );
check( 'settings default to refusing changes', false === Mentazia_GEO_Plugin::settings()['apply_enabled'] && false === Mentazia_GEO_Plugin::settings()['apply_publish'] );
Mentazia_GEO_Apply::routes();
check( 'three routes, all POST', array( 'mentazia-geo/v1/status', 'mentazia-geo/v1/apply', 'mentazia-geo/v1/revert' ) === $GLOBALS['wp_routes'] );

// --- Signature and replay -------------------------------------------------------------
$status_request = signed( 'status', array(), $secret, $now );
check( 'status answers while changes are off', true === Mentazia_GEO_Apply::authorize( $status_request, $now ) );
check( 'apply refused while changes are off', 'mentazia_disabled' === Mentazia_GEO_Apply::authorize( signed( 'apply', array(), $secret, $now ), $now )->get_error_code() );
update_option( 'mentazia_geo_settings', array( 'apply_enabled' => true ) );
check( 'switch on: changes accepted', Mentazia_GEO_Apply::enabled() );
$good = signed( 'apply', array( 'kind' => 'meta' ), $secret, $now, str_repeat( 'a', 32 ) );
check( 'valid signature accepted', true === Mentazia_GEO_Apply::authorize( $good, $now ) );
check( 'same nonce refused as a replay', 'mentazia_replay' === Mentazia_GEO_Apply::authorize( $good, $now )->get_error_code() );
$tampered       = signed( 'apply', array( 'kind' => 'meta' ), $secret, $now );
$tampered->body = json_encode( array( 'kind' => 'page' ) );
check( 'changed body refused', 'mentazia_signature' === Mentazia_GEO_Apply::authorize( $tampered, $now )->get_error_code() );
check( 'other secret refused', 'mentazia_signature' === Mentazia_GEO_Apply::authorize( signed( 'apply', array(), strrev( $secret ), $now ), $now )->get_error_code() );
$moved        = signed( 'apply', array(), $secret, $now );
$moved->route = '/mentazia-geo/v1/revert';
check( 'signature bound to its route', 'mentazia_signature' === Mentazia_GEO_Apply::authorize( $moved, $now )->get_error_code() );
check( 'old request refused', 'mentazia_clock' === Mentazia_GEO_Apply::authorize( signed( 'apply', array(), $secret, $now - 600 ), $now )->get_error_code() );
check( 'unsigned request refused', 'mentazia_signature' === Mentazia_GEO_Apply::authorize( new Mentazia_Test_Request( '/mentazia-geo/v1/apply', '{}', array() ), $now )->get_error_code() );
$big = new Mentazia_Test_Request( '/mentazia-geo/v1/apply', str_repeat( 'x', Mentazia_GEO_Apply::MAX_BODY + 1 ), array() );
check( 'oversized request refused', 'mentazia_too_large' === Mentazia_GEO_Apply::authorize( $big, $now )->get_error_code() );

ob_start();
Mentazia_GEO_Apply::serve( false, new Mentazia_Test_Response( array( 'code' => 'mentazia_x', 'message' => 'Non', 'data' => array() ), 403 ), $good, null );
$served = ob_get_clean();
check( 'errors answered as ok:false with their code', array( 'ok' => false, 'code' => 'mentazia_x', 'message' => 'Non' ) === json_decode( $served, true ) );
check( 'answer signature matches what Mentazia checks', Mentazia_GEO_Apply::sign_response( $secret, str_repeat( 'a', 32 ), $served ) === hash_hmac( 'sha256', "v1-response\n" . str_repeat( 'a', 32 ) . "\n" . hash( 'sha256', $served ), $secret ) );
check( 'other routes left to WordPress', false === Mentazia_GEO_Apply::serve( false, new Mentazia_Test_Response( array(), 200 ), new Mentazia_Test_Request( '/wp/v2/posts', '', array() ), null ) );

$status = Mentazia_GEO_Apply::handle_status( $status_request );
check( 'status reports version and capabilities', MENTAZIA_GEO_VERSION === $status['version'] && true === $status['yoast'] && false === $status['woocommerce'] && true === $status['apply_enabled'] && false === $status['publish_allowed'] );

// --- JSON-LD without duplicates ----------------------------------------------------------
$GLOBALS['seo_override'] = '';
$org                     = array( '@context' => 'https://schema.org', '@type' => 'Organization', 'name' => 'Café Lumière', 'url' => 'https://example.com/', 'logo' => 'https://example.com/logo.png' );
$result                  = apply_ok( 'jsonld', array( 'scope' => 'site', 'json' => $org ) );
check( 'site JSON-LD applied live', 'live' === $result['status'] && 'JSON-LD Organization' === $result['changes'][0]['label'] );
check( 'same change twice is a no-op', true === apply_ok( 'jsonld', array( 'scope' => 'site', 'json' => $org ) )['unchanged'] && 1 === count( Mentazia_GEO_Apply::changes() ) );
ob_start();
Mentazia_GEO_Apply_Output::print_jsonld();
$head = ob_get_clean();
check( 'printed once in the head without an SEO plugin', 1 === substr_count( $head, '"@type":"Organization"' ) );
update_option( 'mentazia_geo_settings', array( 'apply_enabled' => true, 'schema_force' => true ) );
ob_start();
$plugin->print_schema();
check( 'the plugin’s own Organization gives way to Mentazia’s', '' === ob_get_clean() );
update_option( 'mentazia_geo_settings', array( 'apply_enabled' => true ) );
$hostile = apply_ok( 'jsonld', array( 'scope' => 'site', 'json' => array( '@type' => 'WebSite', 'name' => '</script><script>alert(1)</script>' ) ), 'draft', 'chg-hostile-01' );
ob_start();
Mentazia_GEO_Apply_Output::print_jsonld();
$head = ob_get_clean();
check( 'JSON-LD cannot close its script tag', false === strpos( $head, '<script>alert' ) && 2 === substr_count( $head, '</script>' ) );
Mentazia_GEO_Apply::undo_change( 'chg-hostile-01' );
check( 'JSON-LD without a type refused', 'mentazia_jsonld' === apply_ok( 'jsonld', array( 'scope' => 'site', 'json' => array( 'name' => 'x' ) ), 'draft', 'chg-bad-0001' )->get_error_code() );

$GLOBALS['seo_override'] = 'yoast';
ob_start();
Mentazia_GEO_Apply_Output::print_jsonld();
check( 'with Yoast, nothing printed on its own', '' === ob_get_clean() );
$graph = Mentazia_GEO_Apply_Output::merge_graph(
	array(
		array( '@type' => 'Organization', '@id' => 'https://example.com/#organization', 'name' => 'Lumière (Yoast)' ),
		array( '@type' => 'WebSite', 'name' => 'Site' ),
	)
);
check( 'merged into Yoast’s Organization: Yoast keeps its values, gains the missing ones', 2 === count( $graph ) && 'Lumière (Yoast)' === $graph[0]['name'] && 'https://example.com/logo.png' === $graph[0]['logo'] && ! isset( $graph[0]['@context'] ) );
$rank = Mentazia_GEO_Apply_Output::merge_graph( array( 'WebPage' => array( '@type' => 'WebPage' ) ) );
check( 'added to Rank Math’s map when the type is new', isset( $rank['mentazia_0'] ) && 'Organization' === $rank['mentazia_0']['@type'] );
$xss = apply_ok( 'jsonld', array( 'scope' => 'site', 'json' => array( '@type' => 'Service', 'description' => "x</script><script>alert(1)</script>\u{2028}", 'b<x>' => 'k' ) ), 'draft', 'chg-xss-0001' );
check( 'JSON-LD text made inert before it is stored', false === strpos( json_encode( get_option( Mentazia_GEO_Apply::SITE_JSONLD )['chg-xss-0001'], JSON_UNESCAPED_UNICODE ), '<' ) );
$stored                                = get_option( Mentazia_GEO_Apply::SITE_JSONLD );
$stored['chg-legacy-01']               = array( 'json' => array( '@type' => 'Thing', 'name' => '</script><svg onload=alert(1)>' ), 'front' => false );
$GLOBALS['options'][ Mentazia_GEO_Apply::SITE_JSONLD ] = $stored;
$printed = json_encode( Mentazia_GEO_Apply_Output::merge_graph( array( array( '@type' => 'WebSite' ) ) ), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE );
check( 'text merged into an SEO plugin graph cannot close its script tag, even as the plugin encodes it', false === strpos( $printed, '<' ) && false === strpos( $printed, '>' ) && false === strpos( $printed, "\u{2028}" ) && false !== strpos( $printed, 'alert(1)' ) );
unset( $GLOBALS['options'][ Mentazia_GEO_Apply::SITE_JSONLD ]['chg-legacy-01'] );
Mentazia_GEO_Apply::undo_change( 'chg-xss-0001' );
$GLOBALS['seo_override'] = '';

md_post( 501, 'tarifs', array( 'post_type' => 'page', 'post_content' => '<p>Nos prix</p>' ) );
$GLOBALS['singular'] = true;
$GLOBALS['queried']  = 501;
$GLOBALS['front']    = false;
apply_ok( 'jsonld', array( 'scope' => 'page', 'url' => 'https://example.com/tarifs/', 'json' => array( '@type' => 'Product', 'name' => 'Abonnement' ) ), 'draft', 'chg-product-01' );
$types = array_map(
	function ( $node ) {
		return $node['@type'];
	},
	Mentazia_GEO_Apply_Output::current_nodes()
);
check( 'page JSON-LD only on its page, site JSON-LD everywhere', array( 'Organization', 'Product' ) === $types );
check( 'unknown page refused', 'mentazia_not_found' === apply_ok( 'jsonld', array( 'scope' => 'page', 'url' => 'https://example.com/nulle-part/', 'json' => $org ), 'draft', 'chg-nowhere-1' )->get_error_code() );

// --- FAQ ------------------------------------------------------------------------------
$faq = array(
	'url'     => 'https://example.com/tarifs/',
	'heading' => 'Questions',
	'items'   => array( array( 'question' => 'Livrez-vous <b>à Abidjan</b> ?', 'answer' => 'Oui, en 48 heures.' ) ),
	'jsonld'  => array(),
);
check( 'publishing refused unless the site allows it', 'mentazia_publish_not_allowed' === apply_ok( 'faq', $faq, 'publish' )->get_error_code() );
$draft = apply_ok( 'faq', $faq, 'draft' );
check( 'FAQ saved as a draft', 'draft' === $draft['status'] && false === $draft['jsonld_skipped'] );
check( 'draft FAQ hidden from visitors', '<p>Nos prix</p>' === Mentazia_GEO_Apply_Output::content( '<p>Nos prix</p>' ) );
$GLOBALS['can_edit'] = true;
$editor_view         = Mentazia_GEO_Apply_Output::content( '' );
check( 'draft FAQ shown to editors, marked as a draft', false !== strpos( $editor_view, 'mentazia-geo-draft' ) && false !== strpos( $editor_view, 'Livrez-vous à Abidjan ?' ) );
$GLOBALS['can_edit'] = false;
check( 'no FAQPage markup for a draft', ! in_array( 'FAQPage', wp_list_pluck( Mentazia_GEO_Apply_Output::current_nodes(), '@type' ), true ) );
update_option( 'mentazia_geo_settings', array( 'apply_enabled' => true, 'apply_publish' => true ) );
$live = apply_ok( 'faq', $faq, 'publish' );
check( 'new version replaces the draft', 'live' === $live['status'] && 1 === count( get_post_meta( 501, Mentazia_GEO_Apply::META_FAQ ) ) );
$visitor_view = Mentazia_GEO_Apply_Output::content( '' );
check( 'published FAQ shown with escaped text', false !== strpos( $visitor_view, '<h3>Livrez-vous à Abidjan ?</h3>' ) && false === strpos( $visitor_view, 'mentazia-geo-draft' ) );
check( 'FAQPage markup once published', in_array( 'FAQPage', wp_list_pluck( Mentazia_GEO_Apply_Output::current_nodes(), '@type' ), true ) );
$faq_map                   = get_post_meta( 501, Mentazia_GEO_Apply::META_FAQ );
$xss_faq                   = array( 'heading' => '', 'items' => array( array( 'question' => 'Délai ?', 'answer' => 'x</script><script>alert(1)</script>' ) ), 'status' => 'live', 'jsonld' => true );
update_post_meta( 501, Mentazia_GEO_Apply::META_FAQ, array( 'chg-faq-xss-01' => $xss_faq ) + $faq_map );
$GLOBALS['seo_override'] = 'rank-math';
$faq_graph               = json_encode( Mentazia_GEO_Apply_Output::merge_graph( array( 'WebPage' => array( '@type' => 'WebPage' ) ) ), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE );
check( 'FAQ answers merged into an SEO plugin graph stay inert', false !== strpos( $faq_graph, 'FAQPage' ) && false === strpos( $faq_graph, '<' ) );
$GLOBALS['seo_override'] = '';
update_post_meta( 501, Mentazia_GEO_Apply::META_FAQ, $faq_map );
md_post( 502, 'aide', array( 'post_type' => 'page', 'post_content' => '<!-- wp:yoast/faq-block --><div></div>' ) );
$faq_yoast = apply_ok( 'faq', array_merge( $faq, array( 'url' => 'https://example.com/aide/' ) ), 'draft', 'chg-faq-yoast-1' );
check( 'no second FAQPage where a Yoast FAQ block already has one', true === $faq_yoast['jsonld_skipped'] );
Mentazia_GEO_Apply::undo_change( 'chg-faq-yoast-1' );

// --- New page -------------------------------------------------------------------------
update_option( 'mentazia_geo_settings', array( 'apply_enabled' => true ) );
$page = apply_ok(
	'page',
	array(
		'title'            => 'Guide du café',
		'slug'             => 'guide-du-cafe',
		'html'             => '<h2>Bien choisir</h2><p onclick="x()">Texte</p><script>alert(1)</script>',
		'meta_description' => 'Tout savoir.',
		'post_type'        => 'page',
		'jsonld'           => array( array( '@type' => 'Article', 'headline' => 'Guide' ) ),
	)
);
$created = $GLOBALS['inserted'][ $page['post_id'] ];
check( 'page created as a draft by default', 'draft' === $created['post_status'] && 'draft' === $page['status'] );
check( 'page content filtered', false === strpos( $created['post_content'], '<script' ) && false === strpos( $created['post_content'], 'onclick' ) );
check( 'page description written', 'Tout savoir.' === get_post_meta( $page['post_id'], Mentazia_GEO_Apply::META_DESC ) );
check( 'publishing a page refused without permission', 'mentazia_publish_not_allowed' === apply_ok( 'page', array( 'title' => 'X', 'html' => '<p>x</p>' ), 'publish', 'chg-page-pub-1' )->get_error_code() );
Mentazia_GEO_Apply::undo_change( 'chg-page-0001' );
check( 'undoing a created page puts it in the bin', array( $page['post_id'] ) === $GLOBALS['trashed'] );

// --- Titles and descriptions ------------------------------------------------------------------
update_post_meta( 501, Mentazia_GEO_Apply::META_TITLE, 'Ancien titre' );
$meta_result = apply_ok( 'meta', array( 'url' => 'https://example.com/tarifs/', 'title' => 'Tarifs 2027', 'meta_description' => 'Nos prix.' ) );
check( 'before and after shown', 'Ancien titre' === $meta_result['changes'][0]['before'] && 'Tarifs 2027' === $meta_result['changes'][0]['after'] );
check( 'title used for the page', 'Tarifs 2027' === Mentazia_GEO_Apply_Output::document_title( 'Défaut' ) );
ob_start();
Mentazia_GEO_Apply_Output::print_description();
check( 'description printed', '<meta name="description" content="Nos prix.">' . "\n" === ob_get_clean() );
Mentazia_GEO_Apply::undo_change( 'chg-meta-0001' );
check( 'undo restores the old title and removes the new description', 'Ancien titre' === get_post_meta( 501, Mentazia_GEO_Apply::META_TITLE ) && false === metadata_exists( 'post', 501, Mentazia_GEO_Apply::META_DESC ) );
$GLOBALS['seo_override'] = 'yoast';
apply_ok( 'meta', array( 'url' => 'https://example.com/tarifs/', 'title' => 'Tarifs Yoast' ), 'draft', 'chg-meta-yoast' );
check( 'with Yoast, written in Yoast’s own field', 'Tarifs Yoast' === get_post_meta( 501, '_yoast_wpseo_title' ) );
check( 'with Yoast, nothing printed on its own', 'Défaut' === Mentazia_GEO_Apply_Output::document_title( 'Défaut' ) );
Mentazia_GEO_Apply::undo_change( 'chg-meta-yoast' );
check( 'Yoast field removed again', false === metadata_exists( 'post', 501, '_yoast_wpseo_title' ) );
$GLOBALS['seo_override'] = '';

// --- Redirects, llms.txt, robots.txt -------------------------------------------------------------
check( 'redirect to another site refused', 'mentazia_redirect' === apply_ok( 'redirect', array( 'from' => '/ancien', 'to' => 'https://evil.test/' ) )->get_error_code() );
check( 'redirect of the homepage refused', 'mentazia_redirect' === apply_ok( 'redirect', array( 'from' => '/', 'to' => '/x' ) )->get_error_code() );
apply_ok( 'redirect', array( 'from' => 'https://example.com/ancien-tarif/', 'to' => '/tarifs/', 'status' => 301 ) );
$redirect = Mentazia_GEO_Apply_Output::redirect_for( '/ancien-tarif?utm=x' );
check( 'redirect found, with or without slash', null !== $redirect && '/tarifs/' === $redirect['to'] && 301 === $redirect['status'] );
check( 'other paths not redirected', null === Mentazia_GEO_Apply_Output::redirect_for( '/ancien-tarif-2' ) );
Mentazia_GEO_Apply::undo_change( 'chg-redirect-0001' );
check( 'redirect removed by undo', null === Mentazia_GEO_Apply_Output::redirect_for( '/ancien-tarif' ) );

$llms = apply_ok( 'llms-txt', array( 'content' => "# Café Lumière\r\n\n> Torréfacteur" ) );
check( 'llms.txt replaced, before shows the generated one', "# Café Lumière\n\n> Torréfacteur" === get_option( Mentazia_GEO_Apply::LLMS ) && 0 === strpos( $llms['changes'][0]['before'], '# Café Lumière' ) );
Mentazia_GEO_Apply::undo_change( 'chg-llms-txt-0001' );
check( 'llms.txt back to the generated one', false === get_option( Mentazia_GEO_Apply::LLMS ) );

apply_ok( 'llms-txt', array( 'content' => '# A' ), 'draft', 'chg-llms-a-01' );
apply_ok( 'llms-txt', array( 'content' => '# B' ), 'draft', 'chg-llms-b-01' );
Mentazia_GEO_Apply::undo_change( 'chg-llms-a-01' );
check( 'undoing an older llms.txt keeps the newer one', '# B' === get_option( Mentazia_GEO_Apply::LLMS ) );
Mentazia_GEO_Apply::undo_change( 'chg-llms-b-01' );
check( 'undoing the newer one then restores what the site had before both', false === get_option( Mentazia_GEO_Apply::LLMS ) );
apply_ok( 'llms-txt', array( 'content' => '# A' ), 'draft', 'chg-llms-a-02' );
apply_ok( 'llms-txt', array( 'content' => '# B' ), 'draft', 'chg-llms-b-02' );
apply_ok( 'llms-txt', array( 'content' => '# C' ), 'draft', 'chg-llms-c-02' );
Mentazia_GEO_Apply::undo_change( 'chg-llms-b-02' );
Mentazia_GEO_Apply::undo_change( 'chg-llms-c-02' );
check( 'undoing the middle then the newest leaves the oldest', '# A' === get_option( Mentazia_GEO_Apply::LLMS ) );
Mentazia_GEO_Apply::undo_change( 'chg-llms-a-02' );
check( 'and the oldest restores the original', false === get_option( Mentazia_GEO_Apply::LLMS ) );

apply_ok( 'meta', array( 'url' => 'https://example.com/tarifs/', 'title' => 'T1', 'meta_description' => 'D1' ), 'draft', 'chg-meta-a-01' );
apply_ok( 'meta', array( 'url' => 'https://example.com/tarifs/', 'title' => 'T2' ), 'draft', 'chg-meta-b-01' );
Mentazia_GEO_Apply::undo_change( 'chg-meta-a-01' );
check( 'undoing an older title keeps the newer one, and removes only its own description', 'T2' === get_post_meta( 501, Mentazia_GEO_Apply::META_TITLE ) && false === metadata_exists( 'post', 501, Mentazia_GEO_Apply::META_DESC ) );
Mentazia_GEO_Apply::undo_change( 'chg-meta-b-01' );
check( 'undoing the newer title restores the one from before both', 'Ancien titre' === get_post_meta( 501, Mentazia_GEO_Apply::META_TITLE ) );

apply_ok( 'meta', array( 'url' => 'https://example.com/', 'title' => 'H1', 'meta_description' => 'HD1' ), 'draft', 'chg-home-a-01' );
apply_ok( 'meta', array( 'url' => 'https://example.com/', 'title' => 'H2' ), 'draft', 'chg-home-b-01' );
Mentazia_GEO_Apply::undo_change( 'chg-home-a-01' );
check( 'homepage: older change undone, newer title kept', array( 'title' => 'H2' ) === get_option( Mentazia_GEO_Apply::HOME_META ) );
Mentazia_GEO_Apply::undo_change( 'chg-home-b-01' );
check( 'homepage: both undone, nothing left', false === get_option( Mentazia_GEO_Apply::HOME_META ) );

check( 'crawler names only', 'mentazia_robots' === apply_ok( 'robots-rules', array( 'allow' => array( "GPTBot\nDisallow: /" ) ) )->get_error_code() );
apply_ok( 'robots-rules', array( 'allow' => array( 'OAI-SearchBot', 'NouveauBot' ), 'disallow' => array( 'BadBot' ) ) );
$robots = $plugin->filter_robots( "User-agent: *\nDisallow: /wp-admin/\n", '1' );
check( 'robots rules added for crawlers not named yet', false !== strpos( $robots, "# Applied from Mentazia\nUser-agent: NouveauBot\nAllow: /" ) && false !== strpos( $robots, "User-agent: BadBot\nDisallow: /" ) );
check( 'no second group for a crawler already named', 1 === substr_count( $robots, 'User-agent: OAI-SearchBot' ) );

// --- Product feed ----------------------------------------------------------------------------
check( 'product feed needs WooCommerce', 'mentazia_no_woocommerce' === apply_ok( 'product-feed', array( 'format' => 'openai' ) )->get_error_code() );
$products = array( array( 'id' => 'SKU1', 'title' => 'Café <moulu>', 'description' => 'Arabica', 'link' => 'https://example.com/p/1', 'image' => '', 'price' => '12.5', 'in_stock' => true ) );
$shop     = array( 'name' => 'Lumière', 'url' => 'https://example.com/', 'currency' => 'XOF' );
$openai   = json_decode( Mentazia_GEO_Apply_Output::feed_body( $products, 'openai', $shop ), true );
check( 'OpenAI feed fields', '12.50 XOF' === $openai['products'][0]['price'] && 'in_stock' === $openai['products'][0]['availability'] && true === $openai['products'][0]['enable_search'] );
$xml = Mentazia_GEO_Apply_Output::feed_body( $products, 'google-merchant', $shop );
check( 'Merchant feed is escaped XML', false !== strpos( $xml, '<title>Café &lt;moulu&gt;</title>' ) && false !== simplexml_load_string( $xml ) );
if ( ! class_exists( 'WooCommerce' ) ) {
	class WooCommerce {}
	function wc_get_products() {
		return array();
	}
}
apply_ok( 'product-feed', array( 'format' => 'openai' ), 'draft', 'chg-feed-a-01' );
apply_ok( 'product-feed', array( 'format' => 'json' ), 'draft', 'chg-feed-b-01' );
Mentazia_GEO_Apply::undo_change( 'chg-feed-a-01' );
check( 'undoing an older feed keeps the newer one', array( 'format' => 'json' ) === get_option( Mentazia_GEO_Apply::FEED ) );
Mentazia_GEO_Apply::undo_change( 'chg-feed-b-01' );
check( 'undoing the newer feed removes it', false === get_option( Mentazia_GEO_Apply::FEED ) );
apply_ok( 'llms-txt', array( 'content' => '# Old' ), 'draft', 'chg-llms-old-1' );
apply_ok( 'llms-txt', array( 'content' => '# New' ), 'draft', 'chg-llms-new-1' );

// --- Revert route, kill switch, undo all --------------------------------------------------------------
$reverted = Mentazia_GEO_Apply::handle_revert( signed( 'revert', array( 'change_id' => 'chg-robots-rules-0001' ), $secret, $now ) );
check( 'revert route undoes and describes the change', true === $reverted['ok'] && 'robots.txt' === $reverted['changes'][0]['label'] && null === $reverted['changes'][0]['after'] );
check( 'unknown change cannot be reverted', 'mentazia_unknown' === Mentazia_GEO_Apply::handle_revert( signed( 'revert', array( 'change_id' => 'nope-0000' ), $secret, $now ) )->get_error_code() );
update_option( 'mentazia_geo_settings', array( 'apply_enabled' => false ) );
check( 'switch off: nothing applied is shown', array() === Mentazia_GEO_Apply_Output::current_nodes() && '' === Mentazia_GEO_Apply_Output::content( '' ) );
update_option( 'mentazia_geo_settings', array( 'apply_enabled' => true ) );
check( 'switch on again: changes are back', array() !== Mentazia_GEO_Apply_Output::current_nodes() );
Mentazia_GEO_Apply::undo_all();
check( 'undo all leaves nothing', array() === Mentazia_GEO_Apply::changes() && array() === Mentazia_GEO_Apply_Output::current_nodes() && '' === Mentazia_GEO_Apply_Output::content( '' ) );
$undone = wp_list_pluck( get_option( Mentazia_GEO_Apply::LOG ), 'id' );
check( 'undo all goes from the newest change to the oldest and restores the original llms.txt', false === get_option( Mentazia_GEO_Apply::LLMS ) && array_search( 'chg-llms-old-1', $undone, true ) < array_search( 'chg-llms-new-1', $undone, true ) );
$log = get_option( Mentazia_GEO_Apply::LOG );
check( 'every apply, refusal and undo is logged', 'reverted' === $log[0]['action'] && in_array( 'refused', wp_list_pluck( $log, 'action' ), true ) );
Mentazia_GEO_Admin::sanitize( array( 'apply_forget' => '1' ) );
check( 'disconnect deletes the secret', '' === Mentazia_GEO_Apply::secret() && ! Mentazia_GEO_Apply::enabled() );

$GLOBALS['singular'] = false;
$GLOBALS['front']    = true;
delete_option( 'mentazia_geo_settings' );
