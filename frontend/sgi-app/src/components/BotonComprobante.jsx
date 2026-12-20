import { useState } from 'react';
import { FaFilePdf } from 'react-icons/fa';

import api from '../api';
import { descargarComprobante } from '../utils/comprobanteEntrega';

// Descarga el comprobante firmado. Recibe la entrega completa, o solo su id
// (las listas livianas no traen la firma) y la pide al tocar.
const BotonComprobante = ({ entrega, id = entrega?.id, texto = 'PDF' }) => {
  const [estado, setEstado] = useState('listo'); // listo | generando | error

  const descargar = async () => {
    setEstado('generando');
    try {
      await descargarComprobante(entrega || (await api.get(`/entregas-epp/${id}/`)).data);
      setEstado('listo');
    } catch (err) {
      console.error(err);
      setEstado('error');
    }
  };

  return (
    <button
      type="button"
      className="btn-comprobante"
      onClick={descargar}
      disabled={estado === 'generando'}
      title={`Descargar comprobante firmado de la entrega #${id}`}
    >
      <FaFilePdf /> {{ listo: texto, generando: 'Generando…', error: 'Reintentar' }[estado]}
    </button>
  );
};

export default BotonComprobante;
