<?php
/**
 * Plugin Name:       Mentazia GEO
 * Plugin URI:        https://www.mentazia.com/en/features
 * Description:       Makes your site readable and citable by ChatGPT, Gemini, Claude, Perplexity and Google AI: opens robots.txt to AI answer crawlers, publishes an llms.txt, adds Organization structured data and a homepage canonical, publishes a Markdown version of each page for AI assistants, tells Bing about every change through IndexNow, can report AI crawler visits to Mentazia, and can send WooCommerce orders (amount, status and the AI assistant that brought the visit, no customer data) to measure the revenue AI brings. Connect it to Mentazia to apply your audit's fixes and the changes you approve (structured data, FAQ, pages, titles, redirects) automatically, with an undo for each.
 * Version:           1.4.0
 * Requires at least: 6.0
 * Requires PHP:      7.4
 * Author:            Mentazia
 * Author URI:        https://www.mentazia.com
 * License:           GPL-2.0-or-later
 * License URI:       https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain:       mentazia-geo
 * Domain Path:       /languages
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

define( 'MENTAZIA_GEO_VERSION', '1.4.0' );
define( 'MENTAZIA_GEO_FILE', __FILE__ );
define( 'MENTAZIA_GEO_DIR', plugin_dir_path( __FILE__ ) );

require_once MENTAZIA_GEO_DIR . 'includes/class-generator.php';
require_once MENTAZIA_GEO_DIR . 'includes/class-remote.php';
require_once MENTAZIA_GEO_DIR . 'includes/class-plugin.php';
require_once MENTAZIA_GEO_DIR . 'includes/class-indexnow.php';
require_once MENTAZIA_GEO_DIR . 'includes/class-admin.php';
require_once MENTAZIA_GEO_DIR . 'includes/class-markdown.php';
require_once MENTAZIA_GEO_DIR . 'includes/class-ai-traffic.php';
require_once MENTAZIA_GEO_DIR . 'includes/class-orders.php';
require_once MENTAZIA_GEO_DIR . 'includes/class-apply.php';
require_once MENTAZIA_GEO_DIR . 'includes/class-apply-output.php';

Mentazia_GEO_Plugin::instance()->register();
Mentazia_GEO_IndexNow::instance()->register();
Mentazia_GEO_Markdown::instance()->register();
Mentazia_GEO_AI_Traffic::instance()->register();
Mentazia_GEO_Orders::register();
Mentazia_GEO_Apply::register();

if ( is_admin() ) {
	Mentazia_GEO_Admin::instance()->register();
}

register_activation_hook( __FILE__, array( 'Mentazia_GEO_Plugin', 'activate' ) );
register_activation_hook( __FILE__, array( 'Mentazia_GEO_AI_Traffic', 'install' ) );
register_activation_hook( __FILE__, array( 'Mentazia_GEO_Orders', 'install' ) );
register_deactivation_hook( __FILE__, array( 'Mentazia_GEO_Plugin', 'deactivate' ) );
register_deactivation_hook( __FILE__, array( 'Mentazia_GEO_AI_Traffic', 'unschedule' ) );
register_deactivation_hook( __FILE__, array( 'Mentazia_GEO_Orders', 'unschedule' ) );
