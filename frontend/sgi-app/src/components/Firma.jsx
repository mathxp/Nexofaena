import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import SignatureCanvas from 'react-signature-canvas';

/**
 * Recuadro para firmar con el dedo. ref: { vacia(), imagen(), borrar() }.
 *
 * En celulares la ventana cambia de alto al hacer scroll o abrir el teclado:
 * eso no debe borrar la firma. Solo si cambia el ancho (girar el equipo) se
 * rehace el recuadro, porque el trazo quedaría corrido.
 */
const Firma = forwardRef(({ alFirmar }, ref) => {
  const lienzo = useRef(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let ancho = window.innerWidth;
    const alRedimensionar = () => {
      if (window.innerWidth === ancho) return;
      ancho = window.innerWidth;
      setVersion((v) => v + 1);
    };
    window.addEventListener('resize', alRedimensionar);
    return () => window.removeEventListener('resize', alRedimensionar);
  }, []);

  useImperativeHandle(ref, () => ({
    vacia: () => !lienzo.current || lienzo.current.isEmpty(),
    imagen: () => lienzo.current.getCanvas().toDataURL('image/png'),
    borrar: () => lienzo.current?.clear(),
  }), []);

  return (
    <div className="np-firma">
      <SignatureCanvas key={version} ref={lienzo} penColor="#0f2138" minWidth={1.2} maxWidth={3.2} clearOnResize={false} onBegin={alFirmar} />
      <span className="np-firma-linea">Firma del trabajador</span>
    </div>
  );
});
Firma.displayName = 'Firma';

export default Firma;
