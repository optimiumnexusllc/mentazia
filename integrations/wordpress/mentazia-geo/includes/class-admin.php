<?php
/**
 * Settings → Mentazia GEO: what is published, the optional Mentazia link and
 * the latest audit score. Only administrators (manage_options) reach it, every
 * form carries a nonce and the API key is never printed back.
 *
 * @package Mentazia_GEO
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Mentazia_GEO_Admin {

	const PAGE = 'mentazia-geo';

	/** @var Mentazia_GEO_Admin|null */
	private static $instance = null;

	public static function instance() {
		if ( null === self::$instance ) {
			self::$instance = new self();
		}
		return self::$instance;
	}

	public function register() {
		add_action( 'admin_menu', array( $this, 'menu' ) );
		add_action( 'admin_init', array( $this, 'settings' ) );
		add_action( 'admin_post_mentazia_geo_sync', array( $this, 'handle_sync' ) );
		add_action( 'admin_post_mentazia_geo_indexnow', array( $this, 'handle_indexnow' ) );
		add_filter( 'plugin_action_links_' . plugin_basename( MENTAZIA_GEO_FILE ), array( $this, 'action_links' ) );
	}

	public function menu() {
		add_options_page( 'Mentazia GEO', 'Mentazia GEO', 'manage_options', self::PAGE, array( $this, 'render' ) );
	}

	public function action_links( $links ) {
		array_unshift( $links, '<a href="' . esc_url( admin_url( 'options-general.php?page=' . self::PAGE ) ) . '">' . esc_html__( 'Settings', 'mentazia-geo' ) . '</a>' );
		return $links;
	}

	public function settings() {
		register_setting(
			'mentazia_geo',
			Mentazia_GEO_Plugin::OPTION,
			array(
				'type'              => 'array',
				'sanitize_callback' => array( __CLASS__, 'sanitize' ),
				'default'           => Mentazia_GEO_Plugin::defaults(),
			)
		);
	}

	/**
	 * Cleans the submitted settings. An empty API key keeps the saved one, so the
	 * key never has to be sent back to the browser.
	 *
	 * @param mixed $input Submitted values.
	 */
	public static function sanitize( $input ) {
		$input   = is_array( $input ) ? $input : array();
		$current = Mentazia_GEO_Plugin::settings();
		$clean   = array();
		foreach ( array( 'robots', 'allow_training', 'llms', 'schema', 'schema_force', 'canonical', 'indexnow' ) as $flag ) {
			$clean[ $flag ] = ! empty( $input[ $flag ] );
		}
		$profiles = array();
		foreach ( preg_split( '/\s+/', isset( $input['same_as'] ) ? (string) $input['same_as'] : '' ) as $url ) {
			$url = esc_url_raw( trim( $url ), array( 'https' ) );
			if ( '' !== $url ) {
				$profiles[] = $url;
			}
		}
		$clean['same_as'] = implode( "\n", array_slice( array_unique( $profiles ), 0, 20 ) );

		$base = Mentazia_GEO_Remote::api_base( isset( $input['api_base'] ) ? $input['api_base'] : '' );
		if ( null === $base ) {
			add_settings_error( Mentazia_GEO_Plugin::OPTION, 'api_base', __( 'The Mentazia address must start with https://.', 'mentazia-geo' ) );
			$base = $current['api_base'];
		}
		$clean['api_base'] = Mentazia_GEO_Remote::DEFAULT_API === $base ? '' : $base;
		$brand             = isset( $input['brand_id'] ) ? trim( sanitize_text_field( $input['brand_id'] ) ) : '';
		$clean['brand_id'] = preg_match( '/^[A-Za-z0-9_.:-]{0,128}$/', $brand ) ? $brand : $current['brand_id'];
		$key               = isset( $input['api_key'] ) ? trim( sanitize_text_field( $input['api_key'] ) ) : '';
		$clean['api_key']  = ! empty( $input['forget_key'] ) ? '' : ( '' !== $key ? $key : $current['api_key'] );
		// Read raw: a pasted meta tag would be stripped to nothing, and only 32 hex characters are ever kept.
		$token = Mentazia_GEO_Plugin::verification_token( isset( $input['site_verification'] ) ? (string) $input['site_verification'] : '' );
		if ( null === $token ) {
			add_settings_error( Mentazia_GEO_Plugin::OPTION, 'site_verification', __( 'This verification code is not valid: copy it again from Mentazia.', 'mentazia-geo' ) );
			$token = $current['site_verification'];
		}
		$clean['site_verification'] = $token;
		if ( ! empty( $input['forget_key'] ) || '' === $clean['brand_id'] ) {
			delete_option( Mentazia_GEO_Plugin::SNAPSHOT );
		}
		delete_transient( 'mentazia_geo_llms' );
		return Mentazia_GEO_AI_Traffic::sanitize( $input, $current, $clean );
	}

	public function handle_sync() {
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_die( esc_html__( 'You are not allowed to do this.', 'mentazia-geo' ), 403 );
		}
		check_admin_referer( 'mentazia_geo_sync' );
		$result = Mentazia_GEO_Plugin::sync();
		$status = is_wp_error( $result ) ? 'error' : 'ok';
		wp_safe_redirect( add_query_arg( 'mentazia_sync', $status, admin_url( 'options-general.php?page=' . self::PAGE ) ) );
		exit;
	}

	public function handle_indexnow() {
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_die( esc_html__( 'You are not allowed to do this.', 'mentazia-geo' ), 403 );
		}
		check_admin_referer( 'mentazia_geo_indexnow' );
		$status = Mentazia_GEO_IndexNow::send( Mentazia_GEO_IndexNow::all_urls(), true );
		wp_safe_redirect( add_query_arg( 'mentazia_indexnow', (int) $status, admin_url( 'options-general.php?page=' . self::PAGE ) ) );
		exit;
	}

	/** IndexNow's documented answers, in words. */
	public static function indexnow_status_text( $status ) {
		switch ( (int) $status ) {
			case 200:
				return __( 'Pages sent and accepted.', 'mentazia-geo' );
			case 202:
				return __( 'Pages sent. Bing is checking your key, which is normal the first time.', 'mentazia-geo' );
			case 403:
				return __( 'Bing could not read the key file. Check that your site is publicly reachable.', 'mentazia-geo' );
			case 422:
				return __( 'Some addresses are not on your domain.', 'mentazia-geo' );
			case 429:
				return __( 'Too many submissions: Bing asks to wait.', 'mentazia-geo' );
			default:
				return __( 'Bing did not answer. Try again later.', 'mentazia-geo' );
		}
	}

	private static function checkbox( $settings, $key, $label, $help = '' ) {
		printf(
			'<label><input type="checkbox" name="%1$s[%2$s]" value="1" %3$s> %4$s</label>%5$s<br>',
			esc_attr( Mentazia_GEO_Plugin::OPTION ),
			esc_attr( $key ),
			checked( ! empty( $settings[ $key ] ), true, false ),
			esc_html( $label ),
			'' !== $help ? '<p class="description">' . esc_html( $help ) . '</p>' : ''
		);
	}

	public function render() {
		if ( ! current_user_can( 'manage_options' ) ) {
			return;
		}
		$settings = Mentazia_GEO_Plugin::settings();
		$snapshot = get_option( Mentazia_GEO_Plugin::SNAPSHOT );
		$error    = get_option( 'mentazia_geo_last_error' );
		$name     = Mentazia_GEO_Plugin::OPTION;
		$private  = '0' === (string) get_option( 'blog_public', '1' );
		$physical = file_exists( ABSPATH . 'robots.txt' );
		$sync     = isset( $_GET['mentazia_sync'] ) ? sanitize_key( wp_unslash( $_GET['mentazia_sync'] ) ) : ''; // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- display only.
		$sent     = isset( $_GET['mentazia_indexnow'] ) ? (int) $_GET['mentazia_indexnow'] : -1; // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- display only.
		$last     = get_option( Mentazia_GEO_IndexNow::LAST );
		?>
		<div class="wrap">
			<h1>Mentazia GEO</h1>
			<p><?php esc_html_e( 'Make your site readable and citable by ChatGPT, Gemini, Claude, Perplexity and Google AI.', 'mentazia-geo' ); ?></p>

			<?php if ( 'ok' === $sync ) : ?>
				<div class="notice notice-success is-dismissible"><p><?php esc_html_e( 'Audit synchronized.', 'mentazia-geo' ); ?></p></div>
			<?php elseif ( 'error' === $sync && $error ) : ?>
				<div class="notice notice-error is-dismissible"><p><?php echo esc_html( $error ); ?></p></div>
			<?php endif; ?>
			<?php if ( $sent >= 0 ) : ?>
				<div class="notice <?php echo in_array( $sent, array( 200, 202 ), true ) ? 'notice-success' : 'notice-error'; ?> is-dismissible"><p><?php echo esc_html( self::indexnow_status_text( $sent ) ); ?></p></div>
			<?php endif; ?>
			<?php if ( $private ) : ?>
				<div class="notice notice-warning"><p><?php esc_html_e( 'Your site asks search engines not to index it (Settings → Reading). Nothing is published until you change that.', 'mentazia-geo' ); ?></p></div>
			<?php endif; ?>
			<?php if ( $physical ) : ?>
				<div class="notice notice-warning"><p><?php esc_html_e( 'A robots.txt file exists at the root of your server: it is served instead of the one WordPress generates, so the AI crawler rules cannot be added. Delete or edit that file.', 'mentazia-geo' ); ?></p></div>
			<?php endif; ?>

			<?php if ( is_array( $snapshot ) ) : ?>
				<div class="card" style="max-width:640px">
					<h2><?php esc_html_e( 'Your AI visibility score', 'mentazia-geo' ); ?>: <?php echo esc_html( $snapshot['score'] ); ?>/100 (<?php echo esc_html( $snapshot['grade'] ); ?>)</h2>
					<ul>
						<?php foreach ( $snapshot['checks'] as $check_id => $status ) : ?>
							<li><?php echo 'pass' === $status ? '✅' : ( 'warn' === $status ? '⚠️' : '❌' ); ?> <code><?php echo esc_html( $check_id ); ?></code></li>
						<?php endforeach; ?>
					</ul>
					<p class="description">
						<?php
						/* translators: %s: date of the last synchronization. */
						printf( esc_html__( 'Last synchronized: %s', 'mentazia-geo' ), esc_html( wp_date( get_option( 'date_format' ) . ' ' . get_option( 'time_format' ), (int) $snapshot['synced_at'] ) ) );
						?>
					</p>
				</div>
			<?php endif; ?>

			<form method="post" action="options.php">
				<?php settings_fields( 'mentazia_geo' ); ?>
				<h2><?php esc_html_e( 'What is published', 'mentazia-geo' ); ?></h2>
				<table class="form-table" role="presentation">
					<tr><th scope="row">robots.txt</th><td>
						<?php
						self::checkbox( $settings, 'robots', __( 'Allow AI answer crawlers (ChatGPT, Claude, Perplexity…)', 'mentazia-geo' ) );
						self::checkbox( $settings, 'allow_training', __( 'Also allow crawlers that train AI models (GPTBot, ClaudeBot, Google-Extended…)', 'mentazia-geo' ), __( 'Recommended for visibility: models trained on your pages know your brand better.', 'mentazia-geo' ) );
						?>
						<p><a href="<?php echo esc_url( home_url( '/robots.txt' ) ); ?>" target="_blank" rel="noopener"><?php esc_html_e( 'View', 'mentazia-geo' ); ?></a></p>
					</td></tr>
					<tr><th scope="row">llms.txt</th><td>
						<?php self::checkbox( $settings, 'llms', __( 'Publish /llms.txt, a summary of your site for AI assistants', 'mentazia-geo' ) ); ?>
						<p><a href="<?php echo esc_url( home_url( '/llms.txt' ) ); ?>" target="_blank" rel="noopener"><?php esc_html_e( 'View', 'mentazia-geo' ); ?></a></p>
					</td></tr>
					<tr><th scope="row"><?php esc_html_e( 'Structured data', 'mentazia-geo' ); ?></th><td>
						<?php
						self::checkbox( $settings, 'schema', __( 'Add Organization data to the homepage', 'mentazia-geo' ) );
						if ( Mentazia_GEO_Plugin::seo_plugin_active() ) {
							self::checkbox( $settings, 'schema_force', __( 'Add it even though an SEO plugin is active', 'mentazia-geo' ), __( 'Your SEO plugin already publishes this data. Leave this off unless you turned it off there.', 'mentazia-geo' ) );
						}
						?>
						<?php
						if ( ! Mentazia_GEO_Plugin::seo_plugin_active() ) {
							self::checkbox( $settings, 'canonical', __( 'Add a canonical address to the homepage when it lists your latest posts', 'mentazia-geo' ) );
						}
						?>
						<p><label for="mentazia-same-as"><?php esc_html_e( 'Official profiles (LinkedIn, Facebook, Wikipedia…), one https link per line', 'mentazia-geo' ); ?></label><br>
						<textarea id="mentazia-same-as" class="large-text" rows="3" name="<?php echo esc_attr( $name ); ?>[same_as]"><?php echo esc_textarea( $settings['same_as'] ); ?></textarea></p>
					</td></tr>
					<tr><th scope="row">IndexNow</th><td>
						<?php self::checkbox( $settings, 'indexnow', __( 'Tell Bing at once when a page is published, updated or removed', 'mentazia-geo' ), __( 'ChatGPT and Copilot rely heavily on Bing: new pages can appear in their answers much sooner.', 'mentazia-geo' ) ); ?>
						<?php if ( ! empty( $settings['indexnow'] ) ) : ?>
							<p class="description">
								<?php esc_html_e( 'Key file:', 'mentazia-geo' ); ?>
								<a href="<?php echo esc_url( home_url( '/' . Mentazia_GEO_IndexNow::key() . '.txt' ) ); ?>" target="_blank" rel="noopener"><?php echo esc_html( Mentazia_GEO_IndexNow::key() . '.txt' ); ?></a>
								<?php if ( is_array( $last ) ) : ?>
									<br>
									<?php
									/* translators: 1: number of pages, 2: date. */
									printf( esc_html__( 'Last submission: %1$s page(s), %2$s', 'mentazia-geo' ), esc_html( (string) $last['count'] ), esc_html( wp_date( get_option( 'date_format' ) . ' ' . get_option( 'time_format' ), (int) $last['at'] ) ) );
									?>
								<?php endif; ?>
							</p>
						<?php endif; ?>
					</td></tr>
					<?php Mentazia_GEO_Markdown::admin_rows(); ?>
				</table>

				<h2><?php esc_html_e( 'Connect to Mentazia (optional)', 'mentazia-geo' ); ?></h2>
				<p><?php esc_html_e( 'Shows your score here and applies the robots.txt rules from your latest Mentazia audit, refreshed every day.', 'mentazia-geo' ); ?></p>
				<table class="form-table" role="presentation">
					<tr><th scope="row"><label for="mentazia-key"><?php esc_html_e( 'API key', 'mentazia-geo' ); ?></label></th><td>
						<input id="mentazia-key" type="password" class="regular-text" autocomplete="off" name="<?php echo esc_attr( $name ); ?>[api_key]" value="" placeholder="<?php echo '' !== $settings['api_key'] ? esc_attr__( 'Saved. Leave empty to keep it.', 'mentazia-geo' ) : ''; ?>">
						<?php if ( '' !== $settings['api_key'] ) : ?>
							<br><label><input type="checkbox" name="<?php echo esc_attr( $name ); ?>[forget_key]" value="1"> <?php esc_html_e( 'Disconnect (delete the saved key)', 'mentazia-geo' ); ?></label>
						<?php endif; ?>
						<p class="description"><?php esc_html_e( 'Mentazia → Organization → API keys. The "read" permission is enough.', 'mentazia-geo' ); ?></p>
					</td></tr>
					<tr><th scope="row"><label for="mentazia-brand"><?php esc_html_e( 'Brand ID', 'mentazia-geo' ); ?></label></th><td>
						<input id="mentazia-brand" type="text" class="regular-text code" name="<?php echo esc_attr( $name ); ?>[brand_id]" value="<?php echo esc_attr( $settings['brand_id'] ); ?>">
						<p class="description"><?php esc_html_e( 'Shown on the "Site audit" page of your brand in Mentazia.', 'mentazia-geo' ); ?></p>
					</td></tr>
					<tr><th scope="row"><label for="mentazia-verification"><?php esc_html_e( 'Site verification code', 'mentazia-geo' ); ?></label></th><td>
						<input id="mentazia-verification" type="text" class="regular-text code" autocomplete="off" name="<?php echo esc_attr( $name ); ?>[site_verification]" value="<?php echo esc_attr( $settings['site_verification'] ); ?>">
						<p class="description"><?php esc_html_e( 'Mentazia → your brand → Search engines → Connections → "Verify your site": paste the meta tag or its code. The tag is added to your homepage, then click "Verify" in Mentazia.', 'mentazia-geo' ); ?></p>
					</td></tr>
					<tr><th scope="row"><label for="mentazia-base"><?php esc_html_e( 'Mentazia address', 'mentazia-geo' ); ?></label></th><td>
						<input id="mentazia-base" type="url" class="regular-text code" name="<?php echo esc_attr( $name ); ?>[api_base]" value="<?php echo esc_attr( $settings['api_base'] ); ?>" placeholder="<?php echo esc_attr( Mentazia_GEO_Remote::DEFAULT_API ); ?>">
					</td></tr>
				</table>
				<?php Mentazia_GEO_AI_Traffic::render_settings( $settings, $name ); ?>
				<?php submit_button(); ?>
			</form>

			<?php if ( ! empty( $settings['indexnow'] ) && ! $private ) : ?>
				<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>" style="margin-bottom:12px">
					<input type="hidden" name="action" value="mentazia_geo_indexnow">
					<?php wp_nonce_field( 'mentazia_geo_indexnow' ); ?>
					<?php submit_button( __( 'Send all pages to Bing now', 'mentazia-geo' ), 'secondary', 'submit', false ); ?>
				</form>
			<?php endif; ?>
			<?php Mentazia_GEO_Markdown::admin_measure(); ?>
			<?php if ( '' !== $settings['api_key'] && '' !== $settings['brand_id'] ) : ?>
				<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
					<input type="hidden" name="action" value="mentazia_geo_sync">
					<?php wp_nonce_field( 'mentazia_geo_sync' ); ?>
					<?php submit_button( __( 'Synchronize now', 'mentazia-geo' ), 'secondary', 'submit', false ); ?>
				</form>
			<?php endif; ?>
		</div>
		<?php
	}
}
