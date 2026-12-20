import {
  LuArrowLeftRight, LuBriefcase, LuChartColumn, LuClipboardList, LuHouse, LuLayoutGrid, LuPackage, LuUsers,
} from 'react-icons/lu';

import { ENTREGAN, JEFATURA, PANOL } from '../../utils/roles';

// "secciones": pantallas de un mismo tema. Comparten entrada en el menú y se
// cambian con las pestañas de arriba (ver Secciones.jsx).
export const MENU = [
  { path: '/inicio', icon: <LuHouse />, label: 'Inicio' },
  { path: '/entregas', icon: <LuBriefcase />, label: 'Entregar', roles: ENTREGAN },
  { path: '/prestamos', icon: <LuArrowLeftRight />, label: 'Préstamos y devoluciones', roles: PANOL },
  { path: '/recibir', icon: <LuPackage />, label: 'Recibir mercadería', roles: PANOL },
  {
    icon: <LuLayoutGrid />, label: 'Stock', secciones: [
      { path: '/inventario', label: 'Productos', roles: PANOL },
      { path: '/movimientos', label: 'Movimientos', roles: PANOL },
      { path: '/bodegas', label: 'Bodegas', roles: PANOL },
    ],
  },
  {
    icon: <LuClipboardList />, label: 'Conteos', secciones: [
      { path: '/conteo', label: 'Conteo del día', roles: PANOL },
      { path: '/auditorias-inventario', label: 'Conteo completo e historial', roles: PANOL },
    ],
  },
  { path: '/trabajadores', otras: ['/personas'], icon: <LuUsers />, label: 'Personas', roles: ['Administrador'] },
  {
    icon: <LuChartColumn />, label: 'Reportes', secciones: [
      { path: '/reportes', label: 'Entregas y consumo', roles: JEFATURA },
      { path: '/dashboard', label: 'Análisis', roles: JEFATURA },
      { path: '/alertas', label: 'Alertas', roles: PANOL },
    ],
  },
];
