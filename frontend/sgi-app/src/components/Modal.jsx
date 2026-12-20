import { useEffect, useRef } from 'react';
import { LuX } from 'react-icons/lu';

const Modal = ({ titulo, alCerrar, ancho = 720, children }) => {
  const caja = useRef(null);
  const cerrar = useRef(alCerrar);
  cerrar.current = alCerrar;

  useEffect(() => {
    const previo = document.activeElement;
    const alTeclear = (e) => e.key === 'Escape' && cerrar.current();
    document.addEventListener('keydown', alTeclear);
    document.body.style.overflow = 'hidden';
    caja.current?.focus();
    return () => {
      document.removeEventListener('keydown', alTeclear);
      document.body.style.overflow = '';
      previo?.focus?.();
    };
  }, []);

  return (
    <div className="np-velo" onMouseDown={(e) => e.target === e.currentTarget && alCerrar()}>
      <div className="np np-modal" style={{ maxWidth: ancho }} role="dialog" aria-modal="true" aria-label={titulo} tabIndex={-1} ref={caja}>
        <div className="np-fila"><h2>{titulo}</h2><button type="button" className="np-quitar" onClick={alCerrar} aria-label="Cerrar"><LuX /></button></div>
        {children}
      </div>
    </div>
  );
};

export default Modal;
