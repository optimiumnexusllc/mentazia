<?php
/**
 * AI traffic: what is recorded, what is sent, what is never kept.
 *
 * @package Mentazia_GEO
 */

const MZ_KEY = 'mzk_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const MZ_GPTBOT = 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.4; +https://openai.com/gptbot';
const MZ_CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36';

function mz_request( array $overrides ) {
	return array_merge(
		array(
			'ua'      => MZ_CHROME,
			'ip'      => '203.0.113.7',
			'uri'     => '/tarifs?email=someone@example.com',
			'status'  => 200,
			'bytes'   => 1234,
			'referer' => '',
			'time'    => 1765000000,
		),
		$overrides
	);
}

function mz_enable() {
	update_option(
		Mentazia_GEO_Plugin::OPTION,
		array(
			'ai_traffic'  => true,
			'collect_key' => MZ_KEY,
		)
	);
}

mentazia_test(
	'records an AI crawler with its path and status, never the query string',
	function () {
		$event = Mentazia_GEO_AI_Traffic::build_event( mz_request( array( 'ua' => MZ_GPTBOT, 'status' => 404 ) ) );
		assert_same( 'crawl', $event['type'] );
		assert_same( '/tarifs', $event['url'] );
		assert_same( 404, $event['status'] );
		assert_same( 1234, $event['bytes'] );
		assert_same( '203.0.113.7', $event['ip'] );
		assert_same( '2025-12-06T05:46:40+00:00', $event['ts'] );
	}
);

mentazia_test(
	'records a visit from an AI assistant with the referrer cut to its origin',
	function () {
		$event = Mentazia_GEO_AI_Traffic::build_event( mz_request( array( 'referer' => 'https://chatgpt.com/c/abc?q=secret' ) ) );
		assert_same( 'visit', $event['type'] );
		assert_same( 'https://chatgpt.com', $event['referrer'] );
		assert_same( '/tarifs', $event['url'] );
		assert_same( false, isset( $event['ip'] ), 'no IP for a human visit' );
		$tagged = Mentazia_GEO_AI_Traffic::build_event( mz_request( array( 'uri' => '/offre?utm_source=perplexity&x=1' ) ) );
		assert_same( '/offre?utm_source=perplexity', $tagged['url'] );
		$sub = Mentazia_GEO_AI_Traffic::build_event( mz_request( array( 'referer' => 'https://www.perplexity.ai/search' ) ) );
		assert_same( 'visit', $sub['type'] );
	}
);

mentazia_test(
	'ignores ordinary visitors',
	function () {
		assert_same( null, Mentazia_GEO_AI_Traffic::build_event( mz_request( array() ) ) );
		assert_same( null, Mentazia_GEO_AI_Traffic::build_event( mz_request( array( 'referer' => 'https://www.google.com/' ) ) ) );
		assert_same( null, Mentazia_GEO_AI_Traffic::build_event( mz_request( array( 'referer' => 'https://notchatgpt.com/' ) ) ) );
	}
);

mentazia_test(
	'believes Cloudflare\'s header only from Cloudflare, and a forwarded address only from a private proxy',
	function () {
		assert_same( '198.51.100.1', Mentazia_GEO_AI_Traffic::client_ip( array( 'HTTP_CF_CONNECTING_IP' => '198.51.100.1', 'REMOTE_ADDR' => '172.70.1.2' ) ) );
		assert_same( '198.51.100.1', Mentazia_GEO_AI_Traffic::client_ip( array( 'HTTP_CF_CONNECTING_IP' => '198.51.100.1', 'REMOTE_ADDR' => '2606:4700:10::1' ) ) );
		assert_same( '203.0.113.50', Mentazia_GEO_AI_Traffic::client_ip( array( 'HTTP_CF_CONNECTING_IP' => '20.171.206.12', 'REMOTE_ADDR' => '203.0.113.50' ) ), 'a forged header from anywhere else is ignored' );
		assert_same( '198.51.100.1', Mentazia_GEO_AI_Traffic::client_ip( array( 'HTTP_CF_CONNECTING_IP' => '198.51.100.1', 'HTTP_X_FORWARDED_FOR' => '198.51.100.1, 172.70.1.2', 'REMOTE_ADDR' => '127.0.0.1' ) ), 'Cloudflare behind a local proxy' );
		assert_same( '198.51.100.2', Mentazia_GEO_AI_Traffic::client_ip( array( 'HTTP_X_FORWARDED_FOR' => '1.2.3.4, 198.51.100.2', 'REMOTE_ADDR' => '10.0.0.1' ) ) );
		assert_same( '203.0.113.50', Mentazia_GEO_AI_Traffic::client_ip( array( 'HTTP_X_FORWARDED_FOR' => '20.171.206.12', 'REMOTE_ADDR' => '203.0.113.50' ) ), 'no proxy: forwarded address ignored' );
		assert_same( '203.0.113.50', Mentazia_GEO_AI_Traffic::client_ip( array( 'REMOTE_ADDR' => '::ffff:203.0.113.50' ) ) );
		assert_same( '2001:db8::1', Mentazia_GEO_AI_Traffic::client_ip( array( 'REMOTE_ADDR' => '2001:db8::1' ) ) );
		assert_same( '', Mentazia_GEO_AI_Traffic::client_ip( array( 'REMOTE_ADDR' => 'nope' ) ) );
	}
);

mentazia_test(
	'lets a site update the Cloudflare ranges or its address',
	function () {
		add_filter(
			'mentazia_geo_cloudflare_ranges',
			function ( $ranges ) {
				return array_merge( $ranges, array( '203.0.113.0/24' ) );
			}
		);
		assert_same( '198.51.100.1', Mentazia_GEO_AI_Traffic::client_ip( array( 'HTTP_CF_CONNECTING_IP' => '198.51.100.1', 'REMOTE_ADDR' => '203.0.113.50' ) ) );
		assert_same( false, Mentazia_GEO_AI_Traffic::in_range( '172.63.255.255', '172.64.0.0/13' ) );
		assert_same( true, Mentazia_GEO_AI_Traffic::in_range( '172.71.255.255', '172.64.0.0/13' ) );
		assert_same( false, Mentazia_GEO_AI_Traffic::in_range( '2a06:98c8::1', '2a06:98c0::/29' ) );
		assert_same( false, Mentazia_GEO_AI_Traffic::in_range( '104.16.0.1', '2606:4700::/32' ) );
	}
);

mentazia_test(
	'is off until it is switched on with a valid key',
	function () {
		assert_same( false, Mentazia_GEO_AI_Traffic::enabled() );
		update_option( Mentazia_GEO_Plugin::OPTION, array( 'ai_traffic' => true, 'collect_key' => 'wrong' ) );
		assert_same( false, Mentazia_GEO_AI_Traffic::enabled() );
		mz_enable();
		assert_same( true, Mentazia_GEO_AI_Traffic::enabled() );
	}
);

function mz_pending() {
	return Mentazia_GEO_AI_Traffic::pending();
}

mentazia_test(
	'creates its queue table and moves in the queue an earlier version kept in an option',
	function () {
		update_option( Mentazia_GEO_AI_Traffic::QUEUE, array( array( 'n' => 1 ), array( 'n' => 2 ) ) );
		Mentazia_GEO_AI_Traffic::maybe_install();
		assert_same( 1, count( $GLOBALS['wp_dbdelta'] ) );
		assert_same( true, false !== strpos( $GLOBALS['wp_dbdelta'][0], 'CREATE TABLE wp_mentazia_geo_ai_events' ) );
		assert_same( 2, mz_pending() );
		assert_same( false, get_option( Mentazia_GEO_AI_Traffic::QUEUE ) );
		Mentazia_GEO_AI_Traffic::maybe_install();
		assert_same( 1, count( $GLOBALS['wp_dbdelta'] ), 'installed once' );
	}
);

mentazia_test(
	'caps the queue and asks for an early send once a batch is ready',
	function () {
		Mentazia_GEO_AI_Traffic::install();
		for ( $i = 0; $i < Mentazia_GEO_AI_Traffic::MAX_QUEUE + 5; $i++ ) {
			Mentazia_GEO_AI_Traffic::enqueue( array( 'n' => $i ) );
		}
		assert_same( Mentazia_GEO_AI_Traffic::MAX_QUEUE, mz_pending() );
		$oldest = $GLOBALS['wpdb']->get_var( 'SELECT payload FROM wp_mentazia_geo_ai_events ORDER BY id ASC LIMIT 1' );
		assert_same( 5, json_decode( $oldest, true )['n'], 'oldest dropped first' );
		assert_same( true, false !== wp_next_scheduled( Mentazia_GEO_AI_Traffic::CRON ) );
	}
);

mentazia_test(
	'keeps a share per client address and minute, and stores the address only hashed',
	function () {
		Mentazia_GEO_AI_Traffic::install();
		$kept = 0;
		for ( $i = 0; $i < Mentazia_GEO_AI_Traffic::PER_CLIENT_PER_MINUTE + 10; $i++ ) {
			$kept += Mentazia_GEO_AI_Traffic::enqueue( array( 'n' => $i ), '203.0.113.7', 1765000000 ) ? 1 : 0;
		}
		assert_same( Mentazia_GEO_AI_Traffic::PER_CLIENT_PER_MINUTE, $kept );
		assert_same( true, Mentazia_GEO_AI_Traffic::enqueue( array( 'n' => 'other' ), '198.51.100.1', 1765000000 ), 'other clients unaffected' );
		assert_same( true, Mentazia_GEO_AI_Traffic::enqueue( array( 'n' => 'later' ), '203.0.113.7', 1765000061 ), 'a minute later' );
		$stored = $GLOBALS['wpdb']->get_var( "SELECT group_concat(client) FROM wp_mentazia_geo_ai_events" );
		assert_same( false, strpos( $stored, '203.0.113.7' ) );
	}
);

mentazia_test(
	'sends a batch with the key and removes only what it sent',
	function () {
		mz_enable();
		Mentazia_GEO_AI_Traffic::install();
		for ( $i = 0; $i < Mentazia_GEO_AI_Traffic::BATCH + 10; $i++ ) {
			Mentazia_GEO_AI_Traffic::enqueue( array( 'n' => $i ) );
		}
		$GLOBALS['wp_http'] = function () {
			// A visitor's request lands while the batch is on its way.
			Mentazia_GEO_AI_Traffic::enqueue( array( 'n' => 'meanwhile' ) );
			return array( 'response' => array( 'code' => 202 ) );
		};
		assert_same( 202, Mentazia_GEO_AI_Traffic::send_queue() );
		$sent = $GLOBALS['wp_posts_sent'][0];
		assert_same( 'https://app.mentazia.com/api/collect/v1/events', $sent['url'] );
		assert_same( 'Bearer ' . MZ_KEY, $sent['args']['headers']['Authorization'] );
		$events = json_decode( $sent['args']['body'], true )['events'];
		assert_same( Mentazia_GEO_AI_Traffic::BATCH, count( $events ) );
		assert_same( 0, $events[0]['n'] );
		assert_same( 11, mz_pending(), 'the rest and the event queued meanwhile are kept' );
	}
);

mentazia_test(
	'keeps the queue when Mentazia refuses or cannot be reached',
	function () {
		mz_enable();
		Mentazia_GEO_AI_Traffic::install();
		Mentazia_GEO_AI_Traffic::enqueue( array( 'n' => 1 ) );
		$GLOBALS['wp_http'] = function () {
			return array( 'response' => array( 'code' => 401 ) );
		};
		assert_same( 401, Mentazia_GEO_AI_Traffic::send_queue() );
		$GLOBALS['wp_http'] = function () {
			return new WP_Error( 'http_request_failed' );
		};
		assert_same( 0, Mentazia_GEO_AI_Traffic::send_queue() );
		assert_same( 1, mz_pending() );
		assert_same( 0, get_option( Mentazia_GEO_AI_Traffic::LAST )['status'] );
	}
);

mentazia_test(
	'sends nothing before its table exists',
	function () {
		mz_enable();
		assert_same( null, Mentazia_GEO_AI_Traffic::send_queue() );
		assert_same( 0, count( $GLOBALS['wp_posts_sent'] ) );
	}
);

mentazia_test(
	'keeps the saved key when the field is left empty, refuses a malformed one',
	function () {
		$current = array( 'collect_key' => MZ_KEY );
		$kept    = Mentazia_GEO_AI_Traffic::sanitize( array( 'ai_traffic' => '1', 'collect_key' => '' ), $current, array() );
		assert_same( MZ_KEY, $kept['collect_key'] );
		assert_same( true, $kept['ai_traffic'] );
		$bad = Mentazia_GEO_AI_Traffic::sanitize( array( 'ai_traffic' => '1', 'collect_key' => 'abc' ), $current, array() );
		assert_same( MZ_KEY, $bad['collect_key'] );
		$forgotten = Mentazia_GEO_AI_Traffic::sanitize( array( 'forget_collect_key' => '1' ), $current, array( 'llms' => true ) );
		assert_same( '', $forgotten['collect_key'] );
		assert_same( true, $forgotten['llms'], 'other settings untouched' );
	}
);

mentazia_test(
	'empties the queue when tracking is turned off',
	function () {
		Mentazia_GEO_AI_Traffic::install();
		Mentazia_GEO_AI_Traffic::enqueue( array( 'n' => 1 ) );
		Mentazia_GEO_AI_Traffic::sanitize( array(), array( 'collect_key' => MZ_KEY ), array() );
		assert_same( 0, mz_pending() );
	}
);

mentazia_test(
	'recognizes the crawlers added to the catalog: Claude-Agent, Google-Agent, Amzn-User, MistralAI-Index',
	function () {
		foreach ( array( 'Mozilla/5.0 Chrome/141 Claude-Agent/1.0', 'Mozilla/5.0 (compatible; Google-Agent)', 'Mozilla/5.0 (compatible; Amzn-User/0.1)', 'MistralAI-Index/1.0' ) as $ua ) {
			assert_same( true, Mentazia_GEO_AI_Traffic::is_crawler( $ua ), $ua );
		}
	}
);

mentazia_test(
	'forwards the signature of a known signing agent, with the host, method and target it covers',
	function () {
		$server = array(
			'HTTP_SIGNATURE'       => 'sig1=:AAAA:',
			'HTTP_SIGNATURE_INPUT' => 'sig1=("@authority" "signature-agent");created=1;keyid="k";tag="web-bot-auth"',
			'HTTP_SIGNATURE_AGENT' => '"https://chatgpt.com"',
			'HTTP_HOST'            => 'shop.example',
			'REQUEST_METHOD'       => 'GET',
			'REQUEST_URI'          => '/panier?step=2',
			'HTTPS'                => 'on',
		);
		$sig    = Mentazia_GEO_AI_Traffic::signature( $server );
		assert_same( '"https://chatgpt.com"', $sig['agent'] );
		assert_same( 'shop.example', $sig['authority'] );
		assert_same( '/panier?step=2', $sig['target'] );
		assert_same( 'https', $sig['scheme'] );
		$event = Mentazia_GEO_AI_Traffic::build_event( mz_request( array( 'sig' => $sig, 'ms' => 12.4 ) ) );
		assert_same( 'crawl', $event['type'], 'a signed agent with a browser user agent is still recorded' );
		assert_same( '/tarifs', $event['url'] );
		assert_same( 12, $event['ms'] );
		assert_same( $sig, $event['sig'] );
	}
);

mentazia_test(
	'ignores signatures from unknown agents and incomplete ones',
	function () {
		$base = array(
			'HTTP_SIGNATURE'       => 'sig1=:AAAA:',
			'HTTP_SIGNATURE_INPUT' => 'sig1=("@authority")',
			'HTTP_SIGNATURE_AGENT' => '"https://unknown.example"',
		);
		assert_same( null, Mentazia_GEO_AI_Traffic::signature( $base ) );
		assert_same( null, Mentazia_GEO_AI_Traffic::signature( array( 'HTTP_SIGNATURE_AGENT' => '"https://chatgpt.com"' ) ) );
		assert_same( null, Mentazia_GEO_AI_Traffic::build_event( mz_request( array( 'sig' => null ) ) ) );
	}
);
