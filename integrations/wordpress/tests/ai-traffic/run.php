<?php
/**
 * Plain PHP tests, no WordPress install needed: php tests/run.php
 * Each tests/test-*.php file registers cases with mentazia_test().
 *
 * @package Mentazia_GEO
 */

require __DIR__ . '/bootstrap.php';

foreach ( glob( __DIR__ . '/test-*.php' ) as $file ) {
	require $file;
}

$failed = 0;
foreach ( $GLOBALS['mentazia_tests'] as $name => $case ) {
	mentazia_reset();
	try {
		$case();
		echo "ok   {$name}\n";
	} catch ( Throwable $error ) {
		++$failed;
		echo "FAIL {$name}: {$error->getMessage()}\n";
	}
}
echo ( count( $GLOBALS['mentazia_tests'] ) - $failed ) . ' passed, ' . $failed . " failed\n";
exit( $failed > 0 ? 1 : 0 );
