import { readFileSync, existsSync } from "fs";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { sentryVitePlugin } from "@sentry/vite-plugin";

// Certificado autofirmado para probar la cámara del kiosco (reconocimiento
// facial) en un dispositivo real por IP de LAN: los navegadores bloquean
// getUserMedia en cualquier origen que no sea "seguro" (HTTPS o localhost).
// Generado con: openssl req -x509 -nodes -newkey rsa:2048 ... (ver .certs/san.cnf).
// Si no existe, Vite simplemente sirve por HTTP normal (dev en localhost sigue andando).
const certKeyPath = "./.certs/kiosco-dev-key.pem";
const certPath = "./.certs/kiosco-dev-cert.pem";
const httpsConfig =
  existsSync(certKeyPath) && existsSync(certPath)
    ? { key: readFileSync(certKeyPath), cert: readFileSync(certPath) }
    : undefined;

// La misma config de https+proxy sirve para "npm run dev" (desarrollo, con
// HMR) y "npm run preview" (sirve el build de producción ya optimizado) —
// preview es lo que corresponde dejar corriendo de forma sostenida, porque
// el modo dev manda módulos sin bundlear/minificar (más lento para cargar
// el chunk pesado de face-api.js) y hace trabajo extra pensado para
// desarrollo activo, no para dejarlo prendido todo el turno.
const servidorConfig = {
  host: "0.0.0.0",
  // Puerto fijo también en "preview" (que por defecto usa 4173): así la
  // URL que quede guardada en el navegador del kiosco/dispositivos no
  // cambia según si detrás está corriendo dev o preview.
  port: 5173,
  https: httpsConfig,
  proxy: {
    // El navegador le habla a Vite (HTTPS, mismo origen que la página),
    // y Vite reenvía servidor-a-servidor a Django (HTTP, sin TLS) — así
    // el backend no necesita certificado propio ni CORS especial, y no
    // hay contenido mixto (HTTPS llamando a HTTP) que el navegador bloquee.
    "/api": { target: "http://127.0.0.1:8000", changeOrigin: true },
  },
};

export default defineConfig(({ mode }) => {
  // Plan Facial (kiosco): apagado, se ofrece solo el Plan Digital. Se reactiva
  // con VITE_PLAN_FACIAL=true (y PLAN_FACIAL=True en el backend). Apagado, el
  // kiosco y face-api.js ni siquiera entran al build.
  const planFacial = loadEnv(mode, process.cwd(), "VITE_").VITE_PLAN_FACIAL === "true";

  return {
  define: { __PLAN_FACIAL__: JSON.stringify(planFacial) },
  server: servidorConfig,
  preview: servidorConfig,
  // Genera source maps sin el comentario "//# sourceMappingURL" (no se
  // sirven al navegador) para que sentryVitePlugin los suba y los errores
  // de producción en Sentry muestren código real en vez de JS minificado.
  build: {
    sourcemap: "hidden",
  },
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["favicon.svg", "favicon-32x32.png", "apple-touch-icon.png"],
      manifest: {
        name: "NexoFaena SGI",
        short_name: "NexoFaena",
        description: "Sistema de Gestión de Inventario NexoFaena",
        theme_color: "#050b18",
        background_color: "#050b18",
        display: "standalone",
        start_url: "/",
        icons: [
          {
            src: "/pwa-192x192.png",
            sizes: "192x192",
            type: "image/png",
          },
          {
            src: "/pwa-512x512.png",
            sizes: "512x512",
            type: "image/png",
          },
          // Versión sin esquinas redondeadas y con margen de seguridad:
          // Android la recorta con su propia máscara (círculo, gota, etc.).
          {
            src: "/pwa-maskable-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      workbox: {
        // Los pesos de face-api.js (kiosco de reconocimiento facial) no
        // tienen extensión reconocida por el glob por defecto ni caben en
        // el límite de 5MB (face_recognition_model-shard1 pesa ~4.2MB) —
        // sin esto, el service worker nunca los precachea y el kiosco
        // queda sin reconocimiento facial en modo offline.
        globPatterns: ["**/*.{js,css,html,ico,png,svg,webmanifest}", ...(planFacial ? ["models/**/*"] : [])],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
      },
    }),
    // Sube los source maps a Sentry para que los stack traces de producción
    // (JS minificado) muestren el código real. Sin SENTRY_AUTH_TOKEN (dev
    // local, o si nunca se agrega en el hosting) el plugin no sube nada y
    // el build sigue igual — no rompe nada.
    sentryVitePlugin({
      org: process.env.SENTRY_ORG,
      project: process.env.SENTRY_PROJECT,
      authToken: process.env.SENTRY_AUTH_TOKEN,
      telemetry: false,
      sourcemaps: {
        filesToDeleteAfterUpload: ["./dist/**/*.map"],
      },
    }),
  ],
};
});
