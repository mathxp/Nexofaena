import { useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { LuLogOut, LuMenu, LuPlus, LuX } from 'react-icons/lu';

import { limpiarCacheApi } from '../../api';
import { ENTREGAN } from '../../utils/roles';
import { MENU } from './menu';
import LogoNexoFaena from '../Marca/LogoNexoFaena';
import './Sidebar.css';

const Sidebar = () => {
  const navigate = useNavigate();
  const location = useLocation();

  const [isMobileOpen, setIsMobileOpen] = useState(false);

  const role = localStorage.getItem('user_role') || '';
  const username = localStorage.getItem('username') || 'Usuario';

  const handleLogout = () => {
    localStorage.removeItem('access_token');
    localStorage.removeItem('refresh_token');
    localStorage.removeItem('user_role');
    localStorage.removeItem('username');
    localStorage.removeItem('user_id');
    limpiarCacheApi();
    navigate('/');
  };

  const navItemsPermitidos = MENU.filter((item) => !item.roles || item.roles.includes(role))
    .map((item) => ({ ...item, path: item.secciones ? item.secciones.find((x) => x.roles.includes(role))?.path : item.path }))
    .filter((item) => item.path);

  return (
    <>
      <div className="mobile-header">
        <LogoNexoFaena tamano="sm" />

        <button className="mobile-toggle" onClick={() => setIsMobileOpen(!isMobileOpen)}>
          {isMobileOpen ? <LuX /> : <LuMenu />}
        </button>
      </div>

      {isMobileOpen && (
        <div className="sidebar-overlay" onClick={() => setIsMobileOpen(false)}></div>
      )}

      <aside className={`sidebar ${isMobileOpen ? 'open' : ''}`}>
        <div className="sidebar-brand">
          <LogoNexoFaena tamano="md" conBajada bajada="SGI · Pañol" />
        </div>

        <div className="sidebar-menu">
          {ENTREGAN.includes(role) && (
            <button className="menu-nueva" onClick={() => navigate('/entregas')}>
              <LuPlus /> Nueva entrega
            </button>
          )}

          {navItemsPermitidos.map((item) => (
            <button
              key={item.path}
              onClick={() => {
                navigate(item.path);
                setIsMobileOpen(false);
              }}
              className={`menu-item ${(item.secciones ? item.secciones.some((x) => x.path === location.pathname) : location.pathname.startsWith(item.path) || item.otras?.some((r) => location.pathname.startsWith(r))) ? 'active' : ''}`}
            >
              <span className="menu-icon">{item.icon}</span>
              <span className="menu-text">{item.label}</span>
            </button>
          ))}
        </div>

        <div className="sidebar-footer">
          <div className="user-info">
            <span className="user-iniciales">{username.slice(0, 2).toUpperCase()}</span>
            <div>
              <div className="user-name">{username}</div>
              <div className="user-role">{role || 'Sin rol'}</div>
            </div>
          </div>

          <button onClick={handleLogout} className="btn-logout">
            <LuLogOut /> Cerrar sesión
          </button>
        </div>
      </aside>
    </>
  );
};

export default Sidebar;