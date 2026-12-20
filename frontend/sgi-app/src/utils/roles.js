export const PANOL = ['Administrador', 'Supervisor', 'Bodeguero', 'Encargado de Bodega'];
export const ENTREGAN = ['Administrador', 'Bodeguero', 'Encargado de Bodega'];
export const JEFATURA = ['Administrador', 'Supervisor'];
export const AJUSTAN_STOCK = ['Administrador', 'Encargado de Bodega'];
export const rolActual = () => localStorage.getItem('user_role') || '';
