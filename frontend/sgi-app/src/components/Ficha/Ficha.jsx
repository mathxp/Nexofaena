import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { LuChevronLeft, LuDownload } from 'react-icons/lu';

import api from '../../api';
import { cuando, dia, hora } from '../../utils/fechas';
import { descargarHojaTrabajador } from '../../utils/hojaTrabajador';
import { entero } from '../../utils/numeros';
import { ENTREGAN, rolActual } from '../../utils/roles';
import { formatearRut } from '../../utils/rut';
import BotonComprobante from '../BotonComprobante';

const POR_PAGINA = 15;

const resumen = (e) => (e.detalles || []).map((d) => `${d.producto_nombre}${d.talla && d.talla !== 'N/A' ? ` T${d.talla}` : ''}${Number(d.cantidad) > 1 ? ` ×${entero(d.cantidad)}` : ''}${d.unidad_activo_codigo ? ` ${d.unidad_activo_codigo} (préstamo)` : ''}`).join(', ');

const Ficha = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const rol = rolActual();
  const [ficha, setFicha] = useState(null);
  const [entregas, setEntregas] = useState([]);
  const [cuantas, setCuantas] = useState(POR_PAGINA);
  const [error, setError] = useState('');
  const [generando, setGenerando] = useState(false);

  useEffect(() => {
    Promise.all([api.get(`/trabajadores/${id}/ficha/`), api.get(`/entregas-epp/?trabajador=${id}`)])
      .then(([f, e]) => { setFicha(f.data); setEntregas(e.data.filter((x) => x.estado !== 'ANULADA')); })
      .catch(() => setError('No se pudo cargar la ficha.'));
  }, [id]);

  if (!ficha) return <div className="np"><p className="np-vacio">{error || 'Cargando…'}</p></div>;

  const t = ficha.trabajador;
  const nombre = [t.nombres, t.apellido_paterno, t.apellido_materno].filter(Boolean).join(' ');
  const sinFirma = entregas.filter((e) => !e.firma_base64).length;

  const pdf = async () => {
    setGenerando(true);
    setError('');
    try {
      await descargarHojaTrabajador(t, entregas);
    } catch (err) {
      console.error(err);
      setError('No se pudo generar el PDF.');
    } finally {
      setGenerando(false);
    }
  };

  return (
    <div className="np">
      <button type="button" className="np-enlace np-atras" onClick={() => navigate(rol === 'Administrador' ? '/trabajadores' : '/prestamos')}><LuChevronLeft /> {rol === 'Administrador' ? 'Personas' : 'Préstamos'}</button>
      {error && <div className="np-aviso np-rojo" role="alert">{error}</div>}

      <section className="np-tarjeta np-persona">
        <span className="np-avatar np-avatar-grande">{`${t.nombres[0]}${t.apellido_paterno[0]}`.toUpperCase()}</span>
        <div><h1>{nombre}</h1><small>RUT {formatearRut(t.rut)} · {t.cargo}{t.turno ? ` · Turno de ${t.turno === 'dia' ? 'día' : 'noche'}` : ''}{t.activo ? '' : ' · Inactivo'}</small></div>
        <div className="np-acciones">
          {ENTREGAN.includes(rol) && t.activo && <button type="button" className="np-boton" onClick={() => navigate(`/entregas?trabajador=${t.id}`)}>Nueva entrega</button>}
          <button type="button" className="np-boton azul" onClick={pdf} disabled={generando || entregas.length === 0}><LuDownload /> {generando ? 'Generando…' : 'Carpeta para auditoría (PDF)'}</button>
        </div>
      </section>

      <div className="np-ficha">
        <div>
          <section className="np-tarjeta">
            <h2>Tallas</h2>
            <dl className="np-tallas">{[['Guantes', t.talla_guantes], ['Calzado', t.talla_calzado], ['Ropa', t.talla_ropa]].map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v || '—'}</dd></div>)}</dl>
            <small>Se proponen solas al entregar.{rol === 'Administrador' && <> Se cambian en <Link to="/trabajadores">Personas</Link>.</>}</small>
          </section>
          <section className="np-tarjeta">
            <h2>Tiene en su poder</h2>
            {ficha.en_su_poder.map((p) => (
              <div key={p.detalle} className="np-recuadro np-fila"><span><strong>{p.producto}</strong><small>{p.codigo} · desde {cuando(p.desde)}</small></span>{p.devolver_antes_de && <span className={`np-pill ${p.atrasado ? 'np-rojo' : 'np-azul'}`}>{p.atrasado ? 'Debía volver' : 'Devolver'} {cuando(p.devolver_antes_de)}</span>}</div>
            ))}
            {ficha.en_su_poder.length === 0 && <p className="np-vacio">No debe devolver nada.</p>}
          </section>
          <section className="np-tarjeta"><h2>Últimos 30 días</h2><p>Retiró <b>{ficha.unidades_30_dias}</b> unidades de EPP e insumos.</p></section>
        </div>

        <section className="np-tarjeta">
          <div className="np-fila"><h2>Historial de entregas</h2><small>{entregas.length > 0 && (sinFirma ? `${sinFirma} de ${entregas.length} sin firma` : 'Todas firmadas por el trabajador')}</small></div>
          <ul className="np-historial">
            {entregas.slice(0, cuantas).map((e) => (
              <li key={e.id}>
                <span><strong>{dia(e.fecha_entrega)}</strong><small>{hora(e.fecha_entrega)}</small></span>
                <span><strong>{resumen(e)}</strong><small>{e.bodega_nombre} · entregó {e.usuario_nombre}{e.sincronizada_en ? ' · registrado sin señal' : ''}</small></span>
                <BotonComprobante entrega={e} texto="Comprobante" />
              </li>
            ))}
          </ul>
          {entregas.length > cuantas && <button type="button" className="np-boton" onClick={() => setCuantas(cuantas + POR_PAGINA)}>Ver más ({entregas.length - cuantas})</button>}
          {entregas.length === 0 && <p className="np-vacio">Todavía no ha retirado nada.</p>}
        </section>
      </div>
    </div>
  );
};

export default Ficha;
