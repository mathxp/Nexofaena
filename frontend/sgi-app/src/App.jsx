import { Suspense } from 'react';
import { BrowserRouter as Router, Routes, Route, Outlet, Navigate } from 'react-router-dom';

import Sidebar from './components/Sidebar/Sidebar';
import Secciones from './components/Sidebar/Secciones';
import { ENTREGAN, JEFATURA, PANOL } from './utils/roles';
import './pantallas.css';
import ProtectedRoute from './components/ProtectedRoute';
import RoleProtectedRoute from './components/RoleProtectedRoute';
import lazyConRecarga from './utils/lazyConRecarga';
import { useServidorDespierto } from './hooks/useServidorDespierto';
import { MarcaNexoFaena } from './components/Marca/LogoNexoFaena';

// Cada ruta se carga bajo demanda (code-splitting): el bundle inicial ya no
// arrastra ExcelJS/jsPDF/Chart.js/html2canvas de módulos que el usuario puede
// no visitar nunca en la sesión. Sidebar/ProtectedRoute quedan eager porque
// se necesitan de inmediato en cualquier ruta privada.
const Login = lazyConRecarga(() => import('./components/Login/Login'));
const Registro = lazyConRecarga(() => import('./components/Registro/Registro'));
const OlvidePassword = lazyConRecarga(() => import('./components/OlvidePassword/OlvidePassword'));
const ResetPassword = lazyConRecarga(() => import('./components/ResetPassword/ResetPassword'));
const Dashboard = lazyConRecarga(() => import('./components/Dashboard/Dashboard'));
const Trabajadores = lazyConRecarga(() => import('./components/Trabajadores/Trabajadores'));
const Bodegas = lazyConRecarga(() => import('./components/Bodegas/Bodegas'));
const Inventario = lazyConRecarga(() => import('./components/Inventario/Inventario'));
const Movimientos = lazyConRecarga(() => import('./components/Movimientos/Movimientos'));
const Entregas = lazyConRecarga(() => import('./components/Entregas/Entregas'));
const Prestamos = lazyConRecarga(() => import('./components/Prestamos/Prestamos'));
const Inicio = lazyConRecarga(() => import('./components/Inicio/Inicio'));
const Recibir = lazyConRecarga(() => import('./components/Recibir/Recibir'));
const ConteoDelDia = lazyConRecarga(() => import('./components/ConteoDelDia/ConteoDelDia'));
const Ficha = lazyConRecarga(() => import('./components/Ficha/Ficha'));
const Verificar = lazyConRecarga(() => import('./components/Verificar/Verificar'));
const Alertas = lazyConRecarga(() => import('./components/Alertas/Alertas'));
const Reportes = lazyConRecarga(() => import('./components/Reportes/Reportes'));
const AuditoriasInventario = lazyConRecarga(() => import('./components/AuditoriasInventario/AuditoriasInventario'));
// Solo con el Plan Facial (ver vite.config.js).
const Kiosco = __PLAN_FACIAL__ ? lazyConRecarga(() => import('./components/Kiosco/Kiosco')) : null;

// Misma pantalla de arranque que index.html (sus estilos .nx-arranque viven
// ahí): así no hay salto visual entre la carga inicial y la de cada ruta.
const PageLoader = () => (
  <div className="nx-arranque" role="status" aria-label="Cargando">
    <MarcaNexoFaena className="nx-arranque-marca" />
    <div className="nx-arranque-barra" />
  </div>
);

const LayoutConSidebar = () => {
  return (
    <div className="app-layout">
      <Sidebar />
      <main className="main-content">
        <Secciones />
        <Outlet />
      </main>
    </div>
  );
};

function App() {
  useServidorDespierto();

  return (
    <Router>
      <Suspense fallback={<PageLoader />}>
        <Routes>
          {/* Rutas públicas */}
          <Route path="/" element={<Login />} />
          <Route path="/register" element={<Registro />} />
          <Route path="/forgot-password" element={<OlvidePassword />} />
          <Route path="/reset-password/:uid/:token" element={<ResetPassword />} />

          {/* El QR de los comprobantes: cualquiera puede verificar */}
          <Route path="/verificar/:id/:huella" element={<Verificar />} />

          {/* Rutas privadas */}
          <Route element={<ProtectedRoute />}>
            {/* Kiosco de autoservicio: pantalla completa, sin Sidebar — el
                trabajador solo ve esto, nunca el resto del sistema. El
                dispositivo (RPi4/tablet) queda logueado con una cuenta de
                staff (Administrador/Bodeguero) una sola vez. */}
            <Route
              path="/kiosco"
              element={
                __PLAN_FACIAL__ ? (
                  <RoleProtectedRoute allowedRoles={['Administrador', 'Bodeguero']}>
                    <Kiosco />
                  </RoleProtectedRoute>
                ) : <Navigate to="/entregas" replace />
              }
            />

            {/* Entregar: pantalla completa, pensada para la tablet del pañol. */}
            <Route path="/entregas" element={<RoleProtectedRoute allowedRoles={ENTREGAN}><Entregas /></RoleProtectedRoute>} />

            <Route element={<LayoutConSidebar />}>
              <Route path="/inicio" element={<Inicio />} />
              <Route path="/prestamos" element={<RoleProtectedRoute allowedRoles={PANOL}><Prestamos /></RoleProtectedRoute>} />
              <Route path="/recibir" element={<RoleProtectedRoute allowedRoles={PANOL}><Recibir /></RoleProtectedRoute>} />
              <Route path="/conteo" element={<RoleProtectedRoute allowedRoles={PANOL}><ConteoDelDia /></RoleProtectedRoute>} />
              <Route path="/personas/:id" element={<RoleProtectedRoute allowedRoles={PANOL}><Ficha /></RoleProtectedRoute>} />
              <Route path="/trabajadores" element={<RoleProtectedRoute allowedRoles={['Administrador']}><Trabajadores /></RoleProtectedRoute>} />
              <Route path="/inventario" element={<RoleProtectedRoute allowedRoles={PANOL}><Inventario /></RoleProtectedRoute>} />
              <Route path="/movimientos" element={<RoleProtectedRoute allowedRoles={PANOL}><Movimientos /></RoleProtectedRoute>} />
              <Route path="/bodegas" element={<RoleProtectedRoute allowedRoles={PANOL}><Bodegas /></RoleProtectedRoute>} />
              <Route path="/auditorias-inventario" element={<RoleProtectedRoute allowedRoles={PANOL}><AuditoriasInventario /></RoleProtectedRoute>} />
              <Route path="/alertas" element={<RoleProtectedRoute allowedRoles={PANOL}><Alertas /></RoleProtectedRoute>} />
              <Route path="/reportes" element={<RoleProtectedRoute allowedRoles={JEFATURA}><Reportes /></RoleProtectedRoute>} />
              <Route path="/dashboard" element={<RoleProtectedRoute allowedRoles={JEFATURA}><Dashboard /></RoleProtectedRoute>} />

              {/* Direcciones antiguas */}
              <Route path="/dashboard-gerencial" element={<Navigate to="/dashboard" replace />} />
              <Route path="/devoluciones" element={<Navigate to="/prestamos" replace />} />
            </Route>
          </Route>
        </Routes>
      </Suspense>
    </Router>
  );
}

export default App;
