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
	'takes the client address from Cloudflare, then the nearest proxy, then the connection',
	function () {
		assert_same( '198.51.100.1', Mentazia_GEO_AI_Traffic::client_ip( array( 'HTTP_CF_CONNECTING_IP' => '198.51.100.1', 'REMOTE_ADDR' => '10.0.0.1' ) ) );
		assert_same( '198.51.100.2', Mentazia_GEO_AI_Traffic::client_ip( array( 'HTTP_X_FORWARDED_FOR' => '1.2.3.4, 198.51.100.2', 'REMOTE_ADDR' => '10.0.0.1' ) ) );
		assert_same( '2001:db8::1', Mentazia_GEO_AI_Traffic::client_ip( array( 'REMOTE_ADDR' => '2001:db8::1' ) ) );
		assert_same( '', Mentazia_GEO_AI_Traffic::client_ip( array( 'REMOTE_ADDR' => 'nope' ) ) );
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

mentazia_test(
	'caps the queue and asks for an early send once a batch is ready',
	function () {
		for ( $i = 0; $i < Mentazia_GEO_AI_Traffic::MAX_QUEUE + 5; $i++ ) {
			Mentazia_GEO_AI_Traffic::enqueue( array( 'n' => $i ) );
		}
		$queue = get_option( Mentazia_GEO_AI_Traffic::QUEUE );
		assert_same( Mentazia_GEO_AI_Traffic::MAX_QUEUE, count( $queue ) );
		assert_same( 5, $queue[0]['n'], 'oldest dropped first' );
		assert_same( true, false !== wp_next_scheduled( Mentazia_GEO_AI_Traffic::CRON ) );
	}
);

mentazia_test(
	'sends a batch with the key and removes it from the queue on success',
	function () {
		mz_enable();
		for ( $i = 0; $i < Mentazia_GEO_AI_Traffic::BATCH + 10; $i++ ) {
			Mentazia_GEO_AI_Traffic::enqueue( array( 'n' => $i ) );
		}
		assert_same( 202, Mentazia_GEO_AI_Traffic::send_queue() );
		$sent = $GLOBALS['wp_posts_sent'][0];
		assert_same( 'https://app.mentazia.com/api/collect/v1/events', $sent['url'] );
		assert_same( 'Bearer ' . MZ_KEY, $sent['args']['headers']['Authorization'] );
		assert_same( Mentazia_GEO_AI_Traffic::BATCH, count( json_decode( $sent['args']['body'], true )['events'] ) );
		assert_same( 10, count( get_option( Mentazia_GEO_AI_Traffic::QUEUE ) ) );
	}
);

mentazia_test(
	'keeps the queue when Mentazia refuses or cannot be reached',
	function () {
		mz_enable();
		Mentazia_GEO_AI_Traffic::enqueue( array( 'n' => 1 ) );
		$GLOBALS['wp_http'] = function () {
			return array( 'response' => array( 'code' => 401 ) );
		};
		assert_same( 401, Mentazia_GEO_AI_Traffic::send_queue() );
		$GLOBALS['wp_http'] = function () {
			return new WP_Error( 'http_request_failed' );
		};
		assert_same( 0, Mentazia_GEO_AI_Traffic::send_queue() );
		assert_same( 1, count( get_option( Mentazia_GEO_AI_Traffic::QUEUE ) ) );
		assert_same( 0, get_option( Mentazia_GEO_AI_Traffic::LAST )['status'] );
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
