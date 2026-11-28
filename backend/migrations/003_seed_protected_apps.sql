-- =============================================================================
-- NewLauncher v2.0 — Migration 003: Seed Imutável de protected_applications
-- Sincronizado 100% com contracts/security-policy.json
-- Estes aplicativos NUNCA podem ser incluídos em política VPN ou entitlement VPN
-- =============================================================================

BEGIN;

INSERT INTO protected_applications (id, package_name, display_name, category, reason, immutable)
VALUES
    ('prot-netflix-mobile', 'com.netflix.mediaclient', 'Netflix', 'STREAMING_GLOBAL', 'Streaming DRM global nunca deve passar pela VPN comercial', TRUE),
    ('prot-netflix-tv', 'com.netflix.ninja', 'Netflix TV', 'STREAMING_GLOBAL', 'Streaming DRM global nunca deve passar pela VPN comercial', TRUE),
    ('prot-prime-mobile', 'com.amazon.avod.thirdpartyclient', 'Prime Video', 'STREAMING_GLOBAL', 'Streaming DRM global nunca deve passar pela VPN comercial', TRUE),
    ('prot-prime-tv', 'com.amazon.amazonvideo.livingroom', 'Prime Video TV', 'STREAMING_GLOBAL', 'Streaming DRM global nunca deve passar pela VPN comercial', TRUE),
    ('prot-youtube', 'com.google.android.youtube', 'YouTube', 'STREAMING_VIDEO', 'YouTube deve trafegar 100% na internet direta do cliente', TRUE),
    ('prot-youtube-tv', 'com.google.android.youtube.tv', 'YouTube TV', 'STREAMING_VIDEO', 'YouTube TV deve trafegar 100% na internet direta do cliente', TRUE),
    ('prot-youtube-tvkids', 'com.google.android.youtube.tvkids', 'YouTube Kids TV', 'STREAMING_VIDEO', 'YouTube Kids TV deve trafegar 100% na internet direta do cliente', TRUE),
    ('prot-youtube-kids', 'com.google.android.apps.youtube.kids', 'YouTube Kids', 'STREAMING_VIDEO', 'YouTube Kids deve trafegar 100% na internet direta do cliente', TRUE),
    ('prot-smarttube', 'com.liskovsoft.smarttubetv', 'SmartTube', 'STREAMING_VIDEO', 'Cliente YouTube deve trafegar 100% na internet direta', TRUE),
    ('prot-smarttube-beta', 'com.liskovsoft.smarttubetv.beta', 'SmartTube Beta', 'STREAMING_VIDEO', 'Cliente YouTube deve trafegar 100% na internet direta', TRUE),
    ('prot-disney', 'com.disney.disneyplus', 'Disney+', 'STREAMING_GLOBAL', 'Streaming DRM global nunca deve passar pela VPN comercial', TRUE),
    ('prot-max', 'com.wbd.stream', 'Max', 'STREAMING_GLOBAL', 'Streaming DRM global nunca deve passar pela VPN comercial', TRUE),
    ('prot-hbo', 'com.hbo.hbonow', 'HBO', 'STREAMING_GLOBAL', 'Streaming DRM global nunca deve passar pela VPN comercial', TRUE),
    ('prot-globoplay', 'com.globo.globotv', 'Globoplay', 'STREAMING_GLOBAL', 'Streaming comercial de terceiros nunca deve passar pela VPN', TRUE),
    ('prot-spotify-tv', 'com.spotify.tv.android', 'Spotify TV', 'STREAMING_AUDIO', 'Streaming de áudio deve trafegar 100% direto', TRUE),
    ('prot-spotify', 'com.spotify.music', 'Spotify', 'STREAMING_AUDIO', 'Streaming de áudio deve trafegar 100% direto', TRUE),
    ('prot-chrome', 'com.android.chrome', 'Google Chrome', 'BROWSER', 'Navegadores são proibidos na VPN para impedir uso como proxy aberto', TRUE),
    ('prot-firefox', 'org.mozilla.firefox', 'Mozilla Firefox', 'BROWSER', 'Navegadores são proibidos na VPN para impedir uso como proxy aberto', TRUE),
    ('prot-opera', 'com.opera.browser', 'Opera Browser', 'BROWSER', 'Navegadores são proibidos na VPN para impedir uso como proxy aberto', TRUE),
    ('prot-lightning', 'acr.browser.barebones', 'Browser Barebones', 'BROWSER', 'Navegadores são proibidos na VPN para impedir uso como proxy aberto', TRUE),
    ('prot-playstore', 'com.android.vending', 'Google Play Store', 'SYSTEM_STORE', 'Loja e downloads de sistema nunca devem trafegar na VPN', TRUE),
    ('prot-gms', 'com.google.android.gms', 'Google Play Services', 'SYSTEM_GOOGLE', 'Serviços Google são críticos e nunca devem passar pela VPN', TRUE),
    ('prot-gsf', 'com.google.android.gsf', 'Google Services Framework', 'SYSTEM_GOOGLE', 'Serviços Google são críticos e nunca devem passar pela VPN', TRUE),
    ('prot-gsf-login', 'com.google.android.gsf.login', 'Google Account Login', 'SYSTEM_GOOGLE', 'Serviços Google são críticos e nunca devem passar pela VPN', TRUE),
    ('prot-android', 'android', 'Android System', 'ANDROID_SYSTEM', 'Núcleo Android nunca pode entrar no túnel VPN', TRUE),
    ('prot-systemui', 'com.android.systemui', 'Android System UI', 'ANDROID_SYSTEM', 'Sistema Android nunca pode entrar no túnel VPN', TRUE),
    ('prot-settings', 'com.android.settings', 'Android Settings', 'ANDROID_SYSTEM', 'Configurações do sistema nunca podem entrar no túnel VPN', TRUE),
    ('prot-tv-settings', 'com.android.tv.settings', 'Android TV Settings', 'ANDROID_SYSTEM', 'Configurações do sistema nunca podem entrar no túnel VPN', TRUE),
    ('prot-vpndialogs', 'com.android.vpndialogs', 'Android VPN Dialogs', 'ANDROID_SYSTEM', 'Sistema de diálogo VPN não pode entrar no túnel VPN', TRUE),
    ('prot-pkginstaller', 'com.android.packageinstaller', 'Package Installer', 'ANDROID_SYSTEM', 'Instalador de pacotes não pode entrar no túnel VPN', TRUE),
    ('prot-gpkginstaller', 'com.google.android.packageinstaller', 'Google Package Installer', 'ANDROID_SYSTEM', 'Instalador de pacotes não pode entrar no túnel VPN', TRUE),
    ('prot-downloads', 'com.android.providers.downloads', 'Download Provider', 'ANDROID_SYSTEM', 'Downloads do sistema não podem trafegar na VPN', TRUE),
    ('prot-settings-prov', 'com.android.providers.settings', 'Settings Provider', 'ANDROID_SYSTEM', 'Provedor de configurações não pode trafegar na VPN', TRUE),
    ('prot-webview', 'com.android.webview', 'Android WebView', 'ANDROID_SYSTEM', 'WebView do sistema não pode entrar no túnel VPN', TRUE),
    ('prot-gwebview', 'com.google.android.webview', 'Google WebView', 'ANDROID_SYSTEM', 'WebView do sistema não pode entrar no túnel VPN', TRUE),
    ('prot-newlauncher', 'com.newlauncher.tv', 'NewLauncher TV', 'PLATFORM_SELF', 'O próprio launcher, banners e updates NUNCA passam pela VPN', TRUE),
    ('prot-tvguard-launcher', 'com.tvguard.launcher', 'TVGuard Launcher', 'PLATFORM_SELF', 'Launcher da plataforma NUNCA passa pela VPN', TRUE)
ON CONFLICT (package_name) DO NOTHING;

COMMIT;
