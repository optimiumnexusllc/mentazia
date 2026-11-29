<?php
/**
 * The optional link to a Mentazia account: reads the brand's latest site audit
 * (score, checks, robots.txt rules) through the Mentazia API. Everything kept
 * from a response is validated and sanitized here; the API key never leaves the
 * server and is never printed.
 *
 * @package Mentazia_GEO
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Mentazia_GEO_Remote {

	const DEFAULT_API = 'https://app.mentazia.com';

	/**
	 * Fetches and validates the brand's site fixes.
	 *
	 * @param string $api_base  Mentazia address, https only (http allowed for localhost).
	 * @param string $api_key   A Mentazia API key with the "read" scope.
	 * @param string $brand_id  The brand's id, from the Mentazia dashboard URL or the API.
	 * @return array|WP_Error   The stored snapshot, or why it failed.
	 */
	public static function fetch( $api_base, $api_key, $brand_id ) {
		$base = self::api_base( $api_base );
		if ( null === $base ) {
			return new WP_Error( 'mentazia_url', __( 'The Mentazia address must start with https://.', 'mentazia-geo' ) );
		}
		if ( '' === trim( (string) $api_key ) || ! preg_match( '/^[A-Za-z0-9_.:-]{1,128}$/', (string) $brand_id ) ) {
			return new WP_Error( 'mentazia_settings', __( 'Enter your API key and brand ID.', 'mentazia-geo' ) );
		}
		$response = wp_remote_get(
			$base . '/api/v1/brands/' . rawurlencode( $brand_id ) . '/site-fixes',
			array(
				'timeout'     => 45,
				'redirection' => 2,
				'headers'     => array(
					'Authorization' => 'Bearer ' . trim( (string) $api_key ),
					'Accept'        => 'application/json',
					'User-Agent'    => 'MentaziaGEO-WordPress/' . MENTAZIA_GEO_VERSION,
				),
			)
		);
		if ( is_wp_error( $response ) ) {
			return new WP_Error( 'mentazia_network', __( 'Mentazia could not be reached. Try again in a moment.', 'mentazia-geo' ) );
		}
		$code = (int) wp_remote_retrieve_response_code( $response );
		if ( 401 === $code || 403 === $code ) {
			return new WP_Error( 'mentazia_auth', __( 'The API key was refused, or it cannot read this brand.', 'mentazia-geo' ) );
		}
		if ( 404 === $code ) {
			return new WP_Error( 'mentazia_brand', __( 'No brand with this ID in your Mentazia account.', 'mentazia-geo' ) );
		}
		if ( 200 !== $code ) {
			return new WP_Error( 'mentazia_http', __( 'Mentazia answered with an error. Try again later.', 'mentazia-geo' ) );
		}
		$snapshot = self::parse( wp_remote_retrieve_body( $response ) );
		if ( null === $snapshot ) {
			return new WP_Error( 'mentazia_format', __( 'Mentazia sent an unexpected answer.', 'mentazia-geo' ) );
		}
		return $snapshot;
	}

	/**
	 * The validated part of an API response.
	 *
	 * @param string $body JSON body.
	 * @return array|null score, grade, website, audited_at, checks, robots.
	 */
	public static function parse( $body ) {
		$data = json_decode( (string) $body, true );
		if ( ! is_array( $data ) || ! isset( $data['score'], $data['grade'], $data['checks'] ) ) {
			return null;
		}
		$grade = in_array( $data['grade'], array( 'A', 'B', 'C', 'D', 'E' ), true ) ? $data['grade'] : null;
		if ( null === $grade || ! is_numeric( $data['score'] ) || ! is_array( $data['checks'] ) ) {
			return null;
		}
		$checks = array();
		foreach ( $data['checks'] as $check ) {
			if ( is_array( $check ) && isset( $check['id'], $check['status'] )
				&& preg_match( '/^[a-z-]{2,40}$/', (string) $check['id'] )
				&& in_array( $check['status'], array( 'pass', 'warn', 'fail' ), true ) ) {
				$checks[ $check['id'] ] = $check['status'];
			}
		}
		$robots = '';
		foreach ( isset( $data['fixes'] ) && is_array( $data['fixes'] ) ? $data['fixes'] : array() as $fix ) {
			if ( is_array( $fix ) && isset( $fix['kind'], $fix['content'] ) && 'robots-txt' === $fix['kind'] ) {
				$robots = Mentazia_GEO_Generator::sanitize_robots( $fix['content'] );
			}
		}
		$website = isset( $data['website'] ) && preg_match( '#^https?://[^\s<>"]+$#', (string) $data['website'] ) ? (string) $data['website'] : '';
		return array(
			'score'      => max( 0, min( 100, (int) $data['score'] ) ),
			'grade'      => $grade,
			'website'    => $website,
			'audited_at' => isset( $data['auditedAt'] ) ? substr( preg_replace( '/[^0-9TZ:.+-]/', '', (string) $data['auditedAt'] ), 0, 40 ) : '',
			'checks'     => $checks,
			'robots'     => $robots,
		);
	}

	/**
	 * The API base URL, or null when it is not https (or http on localhost, for development).
	 *
	 * @param string $url As entered.
	 */
	public static function api_base( $url ) {
		$url = rtrim( trim( (string) $url ), '/' );
		if ( '' === $url ) {
			return self::DEFAULT_API;
		}
		if ( preg_match( '#^https://[a-z0-9.-]+(:\d+)?$#i', $url ) || preg_match( '#^http://(localhost|127\.0\.0\.1)(:\d+)?$#i', $url ) ) {
			return $url;
		}
		return null;
	}
}
