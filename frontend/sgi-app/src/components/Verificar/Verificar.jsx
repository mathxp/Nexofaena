import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { LuShieldCheck, LuShieldX } from 'react-icons/lu';

import api from '../../api';
import { diaHora } from '../../utils/fechas';
import LogoNexoFaena from '../Marca/LogoNexoFaena';

// Página pública que abre el QR del comprobante.
const Verificar = () => {
  const { id, huella } = useParams();
  const [estado, setEstado] = useState({ cargando: true });

  useEffect(() => {
    api.get(`/verificar/${encodeURIComponent(id)}/${encodeURIComponent(huella)}/`)
      .then((r) => setEstado({ entrega: r.data }))
      .catch((err) => setEstado({ falla: err.response?.status === 404 ? 'falso' : 'conexion' }));
  }, [id, huella]);

  const e = estado.entrega;
  return (
    <div className="np np-verificar">
      <LogoNexoFaena tamano="md" conBajada />
      <section className="np-tarjeta">
        {estado.cargando && <p className="np-vacio">Comprobando el documento…</p>}
        {estado.falla === 'conexion' && <p className="np-vacio">No se pudo comprobar ahora. Intenta de nuevo en un minuto.</p>}
        {estado.falla === 'falso' && <><span className="np-sello np-rojo"><LuShieldX /></span><h1>No se pudo verificar</h1><p>Este documento no corresponde a ningún registro, o sus datos fueron alterados.</p></>}
        {e && (
          <>
            <span className="np-sello np-verde"><LuShieldCheck /></span>
            <h1>Comprobante auténtico</h1>
            {e.estado !== 'COMPLETADA' && <div className="np-aviso np-ambar">Esta entrega figura como {e.estado.toLowerCase()}.</div>}
            <ul className="np-lista">
              <li><span>Trabajador</span><b>{e.trabajador}</b></li><li><span>RUT</span><b>{e.rut}</b></li>
              <li><span>Fecha y hora</span><b>{diaHora(e.fecha)}</b></li><li><span>Bodega</span><b>{e.bodega}</b></li>
              <li><span>Firma del trabajador</span><b>{e.firmada ? 'Sí' : 'No'}</b></li>
            </ul>
            <h2>Recibió</h2>
            <ul className="np-lista">{e.detalles.map((d, i) => <li key={i}><span>{d.producto}<small>{d.codigo}</small></span><b>×{d.cantidad}</b></li>)}</ul>
          </>
        )}
      </section>
    </div>
  );
};

export default Verificar;
