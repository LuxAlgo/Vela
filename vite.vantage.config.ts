import { defineConfig } from 'vite';

const port = Number(process.env.VANTAGE_WEB_PORT ?? 5190);
const apiTarget = process.env.VANTAGE_API_TARGET ?? 'http://127.0.0.1:5191';

// The sandbox preview reaches this server through a proxy: the page is served from the
// public host while the request arrives with the sandbox host header. Vite rejects hosts
// it does not know, so the preview hostnames are added only when the platform supplies
// them; unset (a normal local checkout) leaves Vite's own default in place.
const previewHosts = [
    process.env.BASE44_PUBLIC_HOST_SUFFIX ? `${port}-${process.env.BASE44_PUBLIC_HOST_SUFFIX}` : null,
    process.env.BASE44_SANDBOX_HOST_DOMAIN ? `.${process.env.BASE44_SANDBOX_HOST_DOMAIN}` : null,
].filter((host): host is string => host !== null);

export default defineConfig({
    root: 'frontend',
    server: {
        port,
        strictPort: true,
        host: '0.0.0.0',
        allowedHosts: previewHosts,
        proxy: {
            '/api': apiTarget,
        },
    },
    build: {
        outDir: '../dist/vantage',
        emptyOutDir: true,
    },
});
