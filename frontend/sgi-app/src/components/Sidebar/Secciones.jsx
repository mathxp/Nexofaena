import { NavLink, useLocation } from 'react-router-dom';

import { rolActual } from '../../utils/roles';
import { MENU } from './menu';

// Pestañas entre las pantallas de un mismo tema (Stock, Conteos, Reportes).
const Secciones = () => {
  const { pathname } = useLocation();
  const grupo = MENU.find((m) => m.secciones?.some((s) => s.path === pathname));
  const visibles = grupo?.secciones.filter((s) => s.roles.includes(rolActual())) || [];
  if (visibles.length < 2) return null;

  return (
    <nav className="np-secciones" aria-label={grupo.label}>
      {visibles.map((s) => <NavLink key={s.path} to={s.path}>{s.label}</NavLink>)}
    </nav>
  );
};

export default Secciones;
