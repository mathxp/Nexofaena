import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LuBot, LuSend, LuX } from 'react-icons/lu';

import api from '../../api';
import { PANOL, rolActual } from '../../utils/roles';
import './Asistente.css';

const INICIO = {
  mio: false,
  texto: 'Hola, soy el asistente del pañol. Pregúntame por un producto, una persona o un equipo y te respondo con los datos del sistema.',
  sugerencias: ['¿Qué hay que comprar?', '¿Quién tiene radios?', '¿Cuántos cascos quedan?', '¿Qué está atrasado?', '¿Cuántas entregas hubo hoy?'],
};

const Asistente = () => {
  const navigate = useNavigate();
  const [abierto, setAbierto] = useState(false);
  const [mensajes, setMensajes] = useState([INICIO]);
  const [texto, setTexto] = useState('');
  const [pensando, setPensando] = useState(false);
  const fin = useRef(null);
  const entrada = useRef(null);

  useEffect(() => { fin.current?.scrollIntoView({ block: 'end' }); }, [mensajes, pensando, abierto]);
  useEffect(() => { if (abierto) entrada.current?.focus(); }, [abierto]);

  if (!PANOL.includes(rolActual())) return null;

  const preguntar = async (pregunta) => {
    const limpia = pregunta.trim();
    if (!limpia || pensando) return;
    setTexto('');
    setMensajes((m) => [...m, { mio: true, texto: limpia }]);
    setPensando(true);
    try {
      const { data } = await api.post('/asistente/', { pregunta: limpia });
      setMensajes((m) => [...m, { mio: false, ...data }]);
    } catch {
      setMensajes((m) => [...m, { mio: false, texto: 'No pude consultar los datos. Revisa la conexión e intenta de nuevo.', sugerencias: [limpia] }]);
    } finally {
      setPensando(false);
    }
  };

  return (
    <>
      {abierto && (
        <section className="as" role="dialog" aria-label="Asistente del pañol" onKeyDown={(e) => e.key === 'Escape' && setAbierto(false)}>
          <header><LuBot /><span><strong>Asistente del pañol</strong><small>Responde con los datos del sistema</small></span><button type="button" onClick={() => setAbierto(false)} aria-label="Cerrar"><LuX /></button></header>
          <div className="as-mensajes" aria-live="polite">
            {mensajes.map((m, i) => (
              <div key={i} className={`as-mensaje ${m.mio ? 'mio' : ''}`}>
                <p>{m.texto}</p>
                {m.items?.length > 0 && <ul>{m.items.map((x, j) => <li key={j}><strong>{x.titulo}</strong><small>{x.detalle}</small></li>)}</ul>}
                {m.ir && <button type="button" className="as-ir" onClick={() => { navigate(m.ir.ruta); if (window.innerWidth < 760) setAbierto(false); }}>{m.ir.texto}</button>}
                {i === mensajes.length - 1 && !pensando && m.sugerencias?.length > 0 && <div className="as-sugerencias">{m.sugerencias.map((s) => <button key={s} type="button" onClick={() => preguntar(s)}>{s}</button>)}</div>}
              </div>
            ))}
            {pensando && <div className="as-mensaje as-pensando" aria-label="Buscando"><i /><i /><i /></div>}
            <span ref={fin} />
          </div>
          <form onSubmit={(e) => { e.preventDefault(); preguntar(texto); }}>
            <input ref={entrada} value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={200} placeholder="Escribe tu pregunta…" aria-label="Escribe tu pregunta" />
            <button type="submit" disabled={!texto.trim() || pensando} aria-label="Enviar"><LuSend /></button>
          </form>
        </section>
      )}
      <button type="button" className={`as-boton ${abierto ? 'abierto' : ''}`} onClick={() => setAbierto(!abierto)} aria-label={abierto ? 'Cerrar asistente' : 'Abrir asistente'} aria-expanded={abierto}>{abierto ? <LuX /> : <LuBot />}</button>
    </>
  );
};

export default Asistente;
