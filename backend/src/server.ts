import { createNewLauncherApp } from './app.js';

async function main(): Promise<void> {
  const app = await createNewLauncherApp();
  const { port } = await app.listen(app.config.port, app.config.host);

  console.log(
    JSON.stringify({
      event: 'SERVER_STARTED',
      service: 'newlauncher-backend',
      version: '5.1.0',
      host: app.config.host,
      port,
      dialect: app.db.dialect,
      routes_count: app.router.listRoutes().length,
      protected_apps_seeded: app.seedSummary.protectedAppsSeeded,
      vpn_servers_seeded: app.seedSummary.vpnServersSeeded,
    }),
  );

  const shutdown = async (signal: string) => {
    console.log(JSON.stringify({ event: 'SERVER_SHUTDOWN', signal }));
    await app.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('Falha fatal ao inicializar NewLauncher Backend:', err);
  process.exit(1);
});
