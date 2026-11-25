import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  FaExclamationTriangle,
  FaFileExcel,
  FaChartLine,
  FaShoppingCart,
  FaUserSecret,
  FaSearch,
  FaCoins,
  FaBoxes,
  FaSyncAlt,
  FaInfoCircle,
  FaCheckCircle,
  FaUserFriends,
  FaBell,
  FaBroadcastTower,
  FaTools,
  FaUndo,
  FaBook,
  FaChevronRight,
  FaHourglassHalf,
  FaIdCard,
} from 'react-icons/fa';

import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
  Filler,
} from 'chart.js';

import { Line } from 'react-chartjs-2';
import ExcelJS from 'exceljs';
import { saveAs } from 'file-saver';

import api from '../../api';
import './Dashboard.css';
import { entero } from '../../utils/numeros';

ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
  Filler
);

const UMBRAL_RIESGO_ALTO = 70;
const UMBRAL_RIESGO_MEDIO = 40;

const formatearCLP = (valor) =>
  Number(valor || 0).toLocaleString('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 });

// El backend manda fechas sin hora ("2026-11-02"). new Date() las toma como
// medianoche UTC, y en Chile (UTC-3) eso cae el día anterior: el panel
// mostraba un día menos de plazo para pedir. Se arma como fecha local.
const formatearFecha = (iso) => {
  const [anio, mes, dia] = String(iso).split('-').map(Number);
  return new Date(anio, mes - 1, dia).toLocaleDateString('es-CL');
};

// Urgencia en palabras en vez de un porcentaje: quien lee el panel no
// necesita interpretar "73% de probabilidad de quiebre" para saber qué hacer.
const textoUrgencia = (probabilidad) => {
  if (probabilidad >= UMBRAL_RIESGO_ALTO) return { texto: 'Urgente', clase: 'pg-pill-rojo' };
  if (probabilidad >= UMBRAL_RIESGO_MEDIO) return { texto: 'Pronto', clase: 'pg-pill-ambar' };
  return { texto: 'Planificar', clase: 'pg-pill-azul' };
};

const iniciales = (nombre) =>
  String(nombre || '')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((parte) => parte[0].toUpperCase())
    .join('');

const NotaCalculo = ({ children }) => (
  <p className="pg-nota"><FaInfoCircle /> {children}</p>
);

const Vacio = ({ children }) => (
  <div className="pg-vacio"><FaCheckCircle /> {children}</div>
);

const pluralizar = (cantidad, singular, plural) => `${cantidad} ${cantidad === 1 ? singular : plural}`;

// Quienes ven la parte gerencial (modelos, compras, consumo, dinero). El
// resumen operativo y las alertas los ve cualquier rol.
const ROLES_GERENCIA = ['Administrador', 'Supervisor'];

const ACCESOS_RAPIDOS = [
  { ruta: '/entregas', etiqueta: 'Registrar entrega', Icono: FaTools, roles: ['Administrador', 'Bodeguero'] },
  { ruta: '/devoluciones', etiqueta: 'Devoluciones', Icono: FaUndo, roles: ['Administrador', 'Bodeguero'] },
  { ruta: '/inventario', etiqueta: 'Inventario', Icono: FaBook, roles: ['Administrador', 'Supervisor', 'Bodeguero'] },
];

const ROLES_CON_ALERTAS = ['Administrador', 'Supervisor', 'Bodeguero'];

const tonoAlerta = (tipo) => {
  if (['STOCK_CRITICO', 'INTENTO_SUPLANTACION', 'VENCIMIENTO'].includes(tipo)) return 'rojo';
  if (['STOCK_BAJO', 'ANOMALIA_CONSUMO', 'MANTENIMIENTO', 'CIERRE_TURNO', 'CERTIFICACION'].includes(tipo)) return 'ambar';
  return 'azul';
};

const haceCuanto = (iso) => {
  const minutos = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (minutos < 60) return `hace ${minutos} min`;
  const horas = Math.round(minutos / 60);
  if (horas < 24) return `hace ${horas} h`;
  return `hace ${Math.round(horas / 24)} d`;
};

const OPERATIVO_VACIO = {
  trabajadores_activos: 0, productos_bajo_minimo: 0, alertas_abiertas: 0, radios_por_devolver: 0, alertas_recientes: [],
  certificaciones_vencidas: 0, certificaciones_por_vencer: 0,
};

// Estado de "¿para cuántos días alcanza?" comparado con lo que tarda el proveedor.
const ESTADO_DURACION = {
  agotado: { texto: 'Agotado', clase: 'pg-pill-rojo' },
  pedir_ya: { texto: 'Pedir ya', clase: 'pg-pill-rojo' },
  pronto: { texto: 'Pronto', clase: 'pg-pill-ambar' },
  ok: { texto: 'Alcanza', clase: 'pg-pill-verde' },
};

const textoDias = (dias) => (dias === 1 ? '1 día' : `${dias} días`);

const Dashboard = () => {
  const navigate = useNavigate();
  const rol = localStorage.getItem('user_role') || '';
  const esGerencia = ROLES_GERENCIA.includes(rol);

  const [loading, setLoading] = useState(true);
  const [operativo, setOperativo] = useState(OPERATIVO_VACIO);
  const [error, setError] = useState('');
  const [actualizadoEn, setActualizadoEn] = useState(null);

  const [prediccionSemanal, setPrediccionSemanal] = useState({
    historico: { labels: [], data: [] },
    proyeccion_proxima_semana: 0,
    confiable: false,
  });
  const [prediccionProducto, setPrediccionProducto] = useState([]);
  const [presupuestoProyectado, setPresupuestoProyectado] = useState({ semanal_clp: 0, mensual_clp: 0 });
  const [quiebreStock, setQuiebreStock] = useState([]);
  const [duracionStock, setDuracionStock] = useState([]);
  const [recomendaciones, setRecomendaciones] = useState([]);
  const [anomalias, setAnomalias] = useState([]);
  const [capitalInmovilizado, setCapitalInmovilizado] = useState({ items: [], total_clp: 0, cantidad_items: 0 });

  const [resumenAbc, setResumenAbc] = useState({});
  const [abcConfiable, setAbcConfiable] = useState(false);
  const [abcMotivo, setAbcMotivo] = useState('');

  const [busqueda, setBusqueda] = useState('');
  const [busquedaResultado, setBusquedaResultado] = useState(null);
  const [busquedaLoading, setBusquedaLoading] = useState(false);
  const [busquedaError, setBusquedaError] = useState('');

  useEffect(() => {
    cargarDashboard();
  }, []);

  const cargarDashboard = async () => {
    try {
      setLoading(true);
      setError('');

      const [operativoRes, resumenRes, mlAvanzadoRes] = await Promise.allSettled([
        api.get('/dashboard/operativo/'),
        ...(esGerencia ? [api.get('/dashboard/resumen/'), api.get('/dashboard/ml-avanzado/')] : []),
      ]);

      if (operativoRes.status === 'fulfilled') {
        setOperativo({ ...OPERATIVO_VACIO, ...operativoRes.value.data });
      } else {
        console.error(operativoRes.reason);
        setError('No se pudo cargar el resumen de la operación. Intenta recargar la página.');
      }

      if (!esGerencia) return;

      if (resumenRes.status === 'fulfilled') {
        const data = resumenRes.value.data || {};

        setPrediccionSemanal({
          historico: data.prediccion_consumo?.historico || { labels: [], data: [] },
          proyeccion_proxima_semana: Number(data.prediccion_consumo?.proyeccion_proxima_semana || 0),
          confiable: Boolean(data.prediccion_consumo?.confiable),
        });
        setPrediccionProducto(Array.isArray(data.prediccion_consumo_producto) ? data.prediccion_consumo_producto : []);
        setPresupuestoProyectado(data.presupuesto_proyectado || { semanal_clp: 0, mensual_clp: 0 });
        setQuiebreStock(Array.isArray(data.quiebre_stock) ? data.quiebre_stock : []);
        setDuracionStock(Array.isArray(data.duracion_stock) ? data.duracion_stock : []);
        setRecomendaciones(Array.isArray(data.recomendaciones_reposicion) ? data.recomendaciones_reposicion : []);
        setAnomalias(Array.isArray(data.anomalias_consumo) ? data.anomalias_consumo : []);
        setCapitalInmovilizado(data.capital_inmovilizado || { items: [], total_clp: 0, cantidad_items: 0 });
      } else {
        console.error(resumenRes.reason);
        setError('No se pudo cargar el análisis de la bodega. Intenta recargar la página.');
      }

      if (mlAvanzadoRes.status === 'fulfilled') {
        const data = mlAvanzadoRes.value.data || {};

        const abc = data.clasificacion_abc || {};
        setResumenAbc(abc.resumen || {});
        setAbcConfiable(Boolean(abc.confiable));
        setAbcMotivo(abc.motivo || '');
      } else {
        console.error(mlAvanzadoRes.reason);
        setResumenAbc({});
        setAbcConfiable(false);
        setAbcMotivo('No se pudo cargar la clasificación ABC de inventario.');
      }
    } finally {
      setActualizadoEn(new Date());
      setLoading(false);
    }
  };

  const ejecutarBusqueda = async (e) => {
    e.preventDefault();
    const consulta = busqueda.trim();
    if (!consulta) return;

    try {
      setBusquedaLoading(true);
      setBusquedaError('');

      const response = await api.get('/dashboard/ml-busqueda/', { params: { q: consulta } });
      setBusquedaResultado(response.data);
    } catch (err) {
      console.error(err);
      setBusquedaResultado(null);
      setBusquedaError('No se pudo ejecutar la búsqueda. Intenta nuevamente.');
    } finally {
      setBusquedaLoading(false);
    }
  };

  const exportarDashboardExcel = async () => {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'NexoFaena SGI';
    workbook.created = new Date();

    const estiloTitulo = (cell, texto, color = 'FF0F2647') => {
      cell.value = texto;
      cell.font = { bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
    };

    const estiloHeader = (row) => {
      row.eachCell((cell) => {
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F6FD1' } };
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
      });
    };

    const resumen = workbook.addWorksheet('Resumen IA');
    resumen.mergeCells('A1:D1');
    estiloTitulo(resumen.getCell('A1'), 'NEXOFAENA SGI - PANEL GERENCIAL');
    resumen.getRow(1).height = 28;
    resumen.columns = [{ width: 34 }, { width: 22 }, { width: 22 }, { width: 22 }];
    resumen.addRow([]);
    resumen.addRow(['Generado', new Date().toLocaleString()]);
    resumen.addRow(['Proyección próxima semana (Regresión Lineal)', `${prediccionSemanal.proyeccion_proxima_semana} unidades`]);
    resumen.addRow(['Productos con riesgo de quiebre (Regresión Logística)', quiebreStock.length]);
    resumen.addRow(['Recomendaciones de reposición activas', recomendaciones.length]);
    resumen.addRow(['Anomalías de consumo detectadas (K-Means)', anomalias.length]);

    const planificacion = workbook.addWorksheet('Planificación y Compras');
    planificacion.columns = [
      { header: 'Producto', key: 'producto', width: 32 },
      { header: 'Bodega', key: 'bodega', width: 24 },
      { header: 'Proyección semana', key: 'semana', width: 18 },
      { header: 'Proyección mes', key: 'mes', width: 18 },
      { header: 'Algoritmo', key: 'algoritmo', width: 20 },
    ];
    estiloHeader(planificacion.getRow(1));
    prediccionProducto.forEach((p) => {
      planificacion.addRow({
        producto: p.producto_nombre,
        bodega: p.bodega_nombre,
        semana: p.proyeccion_semana,
        mes: p.proyeccion_mes,
        algoritmo: p.algoritmo,
      });
    });

    const prevencion = workbook.addWorksheet('Prevención Operativa');
    prevencion.columns = [
      { header: 'Producto', key: 'producto', width: 30 },
      { header: 'Bodega', key: 'bodega', width: 22 },
      { header: 'Stock actual', key: 'stock', width: 14 },
      { header: 'Días restantes', key: 'dias', width: 16 },
      { header: 'Tiempo reposición (días)', key: 'reposicion', width: 20 },
      { header: 'Probabilidad de quiebre', key: 'prob', width: 20 },
    ];
    estiloHeader(prevencion.getRow(1));
    quiebreStock.forEach((q) => {
      prevencion.addRow({
        producto: q.producto_nombre,
        bodega: q.bodega_nombre,
        stock: entero(q.stock_actual),
        dias: q.dias_restantes_estimados,
        reposicion: q.tiempo_reposicion_dias,
        prob: `${q.probabilidad_quiebre}%`,
      });
    });

    prevencion.addRow([]);
    const headerReco = prevencion.addRow(['Recomendaciones de reposición']);
    headerReco.getCell(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    headerReco.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F2647' } };
    const headerReco2 = prevencion.addRow(['Producto', 'Bodega', 'Pedir antes de', 'Cantidad sugerida', 'Riesgo']);
    estiloHeader(headerReco2);
    recomendaciones.forEach((r) => {
      prevencion.addRow([
        r.producto_nombre,
        r.bodega_nombre,
        formatearFecha(r.fecha_sugerida_pedido),
        r.cantidad_sugerida,
        `${r.probabilidad_quiebre}%`,
      ]);
    });

    const auditoria = workbook.addWorksheet('Auditoría Robo Hormiga');
    auditoria.columns = [
      { header: 'Trabajador', key: 'trabajador', width: 28 },
      { header: 'Producto destacado', key: 'producto', width: 26 },
      { header: 'Bodega', key: 'bodega', width: 22 },
      { header: 'Total mes', key: 'total', width: 14 },
      { header: 'N° entregas', key: 'entregas', width: 14 },
      { header: 'Algoritmo', key: 'algoritmo', width: 20 },
      { header: 'Mensaje', key: 'mensaje', width: 60 },
    ];
    estiloHeader(auditoria.getRow(1));
    anomalias.forEach((a) => {
      auditoria.addRow({
        trabajador: a.trabajador_nombre,
        producto: a.producto_nombre,
        bodega: a.bodega_nombre,
        total: a.cantidad_mes,
        entregas: a.num_entregas,
        algoritmo: a.algoritmo,
        mensaje: a.mensaje,
      });
    });

    const buffer = await workbook.xlsx.writeBuffer();
    const blob = new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });

    saveAs(blob, `NexoFaena_Modelo_IA_${Date.now()}.xlsx`);
  };

  ChartJS.defaults.color = '#9aabc4';
  ChartJS.defaults.font.family = "'Inter', sans-serif";

  const historico = prediccionSemanal.historico.data;
  const ultimoReal = historico.length ? historico[historico.length - 1] : null;

  const chartDataHistorico = {
    labels: [...prediccionSemanal.historico.labels, 'Próx.'],
    datasets: [
      {
        label: 'Entregadas',
        data: [...historico, null],
        borderColor: '#3d8ff0',
        borderWidth: 2.5,
        pointRadius: 0,
        pointHoverRadius: 5,
        fill: true,
        tension: 0.35,
        backgroundColor: (contexto) => {
          const { ctx, chartArea } = contexto.chart;
          if (!chartArea) return 'rgba(61, 143, 240, 0.15)';
          const degradado = ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
          degradado.addColorStop(0, 'rgba(61, 143, 240, 0.32)');
          degradado.addColorStop(1, 'rgba(61, 143, 240, 0)');
          return degradado;
        },
      },
      {
        // Tramo punteado desde la última semana real hasta lo estimado.
        label: 'Estimado',
        data: [...historico.map((_, i) => (i === historico.length - 1 ? ultimoReal : null)), prediccionSemanal.proyeccion_proxima_semana],
        borderColor: '#22d3ee',
        borderWidth: 2,
        borderDash: [6, 6],
        pointRadius: (contexto) => (contexto.dataIndex === historico.length ? 5 : 0),
        pointBackgroundColor: '#22d3ee',
        fill: false,
      },
    ],
  };

  const chartOptionsConsumo = {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: '#0f2647',
        borderColor: 'rgba(91, 178, 255, 0.25)',
        borderWidth: 1,
        padding: 10,
        displayColors: false,
        filter: (item) => item.raw !== null && !(item.datasetIndex === 1 && item.dataIndex < historico.length),
        callbacks: { label: (item) => `${item.dataset.label}: ${item.formattedValue} unidades` },
      },
    },
    scales: {
      y: {
        beginAtZero: true,
        border: { display: false },
        grid: { color: 'rgba(255, 255, 255, 0.06)' },
        ticks: { maxTicksLimit: 5 },
      },
      x: { grid: { display: false }, border: { display: false }, ticks: { maxRotation: 0, autoSkipPadding: 12 } },
    },
  };

  const productosPorAgotarse = quiebreStock.filter((q) => q.probabilidad_quiebre >= UMBRAL_RIESGO_ALTO).length;

  const masConsumidos = [...prediccionProducto]
    .sort((a, b) => b.proyeccion_mes - a.proyeccion_mes)
    .slice(0, 3);

  const valorTotalAbc = ['A', 'B', 'C'].reduce((total, clase) => total + Number(resumenAbc[clase]?.valor_stock_clp || 0), 0);

  // Cuatro cifras que responden "¿cómo estamos?" de un vistazo. El estado
  // (requiere acción / revisar / en orden) se decide acá para que la persona
  // no tenga que interpretar el número.
  const indicadores = [
    {
      titulo: 'Productos por agotarse',
      valor: productosPorAgotarse,
      ayuda: 'con alto riesgo de quedarse sin stock',
      estado: productosPorAgotarse > 0 ? 'rojo' : 'verde',
      Icono: FaExclamationTriangle,
    },
    {
      titulo: 'Gasto estimado del mes',
      valor: formatearCLP(presupuestoProyectado.mensual_clp),
      ayuda: 'para reponer lo que se va a consumir',
      estado: 'azul',
      Icono: FaCoins,
    },
    {
      titulo: 'Consumos fuera de lo normal',
      valor: anomalias.length,
      ayuda: anomalias.length === 1 ? 'trabajador a revisar (últimos 30 días)' : 'trabajadores a revisar (últimos 30 días)',
      estado: anomalias.length > 0 ? 'ambar' : 'verde',
      Icono: FaUserSecret,
    },
    {
      titulo: 'Dinero detenido en bodega',
      valor: formatearCLP(capitalInmovilizado.total_clp),
      ayuda: 'en productos con stock para más de 6 meses',
      estado: capitalInmovilizado.total_clp > 0 ? 'ambar' : 'verde',
      Icono: FaBoxes,
    },
  ];

  // Para quien no ve la parte gerencial: las mismas tarjetas, con datos de la operación.
  const indicadoresOperacion = [
    {
      titulo: 'Productos bajo el mínimo',
      valor: operativo.productos_bajo_minimo,
      ayuda: 'hay que reponerlos',
      estado: operativo.productos_bajo_minimo > 0 ? 'rojo' : 'verde',
      Icono: FaExclamationTriangle,
    },
    {
      titulo: 'Alertas sin atender',
      valor: operativo.alertas_abiertas,
      ayuda: 'en la sección Alertas',
      estado: operativo.alertas_abiertas > 0 ? 'ambar' : 'verde',
      Icono: FaBell,
    },
    {
      titulo: 'Radios por devolver',
      valor: operativo.radios_por_devolver,
      ayuda: 'equipos prestados aún afuera',
      estado: operativo.radios_por_devolver > 0 ? 'ambar' : 'verde',
      Icono: FaBroadcastTower,
    },
    {
      titulo: 'Trabajadores activos',
      valor: operativo.trabajadores_activos,
      ayuda: 'en la faena',
      estado: 'azul',
      Icono: FaUserFriends,
    },
  ];

  const ETIQUETA_ESTADO = {
    rojo: 'Requiere acción', ambar: 'Revisar', verde: 'En orden', azul: esGerencia ? 'Proyección' : 'Total',
  };

  const tarjetas = esGerencia ? indicadores : indicadoresOperacion;
  // La reserva es respaldo (no entrega al trabajador): su "duración" no es la que importa.
  const proximosAAgotarse = duracionStock
    .filter((d) => d.dias_restantes !== null && !/reserva/i.test(d.bodega_nombre))
    .slice(0, 8);
  const accesos = ACCESOS_RAPIDOS.filter((a) => a.roles.includes(rol));
  const puedeVerAlertas = ROLES_CON_ALERTAS.includes(rol);

  return (
    <div className="pg">
      <header className="pg-encabezado">
        <div>
          <h1 className="pg-titulo">Dashboard</h1>
          <p className="pg-subtitulo">
            {esGerencia ? 'Lo más importante de la bodega, explicado en simple.' : 'Resumen de la operación del pañol.'}
            {actualizadoEn && (
              <span className="pg-actualizado">
                {' '}Actualizado a las {actualizadoEn.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}.
              </span>
            )}
          </p>
        </div>

        <div className="pg-acciones">
          <button type="button" className="pg-boton" onClick={cargarDashboard} disabled={loading}>
            <FaSyncAlt className={loading ? 'pg-girando' : ''} /> Actualizar
          </button>
          {esGerencia && (
            <button type="button" className="pg-boton pg-boton-primario" onClick={exportarDashboardExcel} disabled={loading}>
              <FaFileExcel /> Exportar Excel
            </button>
          )}
        </div>
      </header>

      {error && <div className="pg-aviso pg-aviso-error"><FaExclamationTriangle /> {error}</div>}

      {/* ============ RESUMEN ============ */}
      <div className="pg-indicadores">
        {tarjetas.map(({ titulo, valor, ayuda, estado, Icono }) => (
          <div key={titulo} className="pg-indicador">
            <div className="pg-indicador-cabecera">
              <span className={`pg-icono pg-icono-${estado}`}><Icono /></span>
              <span className={`pg-pill pg-pill-${estado}`}>{ETIQUETA_ESTADO[estado]}</span>
            </div>
            <div className="pg-indicador-titulo">{titulo}</div>
            <div className="pg-indicador-valor">{loading ? <span className="pg-esqueleto" /> : valor}</div>
            <div className="pg-indicador-ayuda">{ayuda}</div>
          </div>
        ))}
      </div>

      {/* ============ OPERACIÓN (todos los roles) ============ */}
      {esGerencia && (
        <div className="pg-operacion">
          <span><FaBell /> <strong className="pg-num">{operativo.alertas_abiertas}</strong> alertas sin atender</span>
          <span><FaBroadcastTower /> <strong className="pg-num">{operativo.radios_por_devolver}</strong> radios por devolver</span>
          <span><FaExclamationTriangle /> <strong className="pg-num">{operativo.productos_bajo_minimo}</strong> productos bajo el mínimo</span>
          <span><FaUserFriends /> <strong className="pg-num">{operativo.trabajadores_activos}</strong> trabajadores activos</span>
          {(operativo.certificaciones_vencidas > 0 || operativo.certificaciones_por_vencer > 0) && (
            <button type="button" className="pg-operacion-enlace" onClick={() => navigate('/certificaciones')}>
              <FaIdCard />
              {operativo.certificaciones_vencidas > 0 && (
                <><strong className="pg-num">{operativo.certificaciones_vencidas}</strong> certificaciones vencidas</>
              )}
              {operativo.certificaciones_vencidas > 0 && operativo.certificaciones_por_vencer > 0 && ' · '}
              {operativo.certificaciones_por_vencer > 0 && (
                <><strong className="pg-num">{operativo.certificaciones_por_vencer}</strong> por vencer</>
              )}
            </button>
          )}
        </div>
      )}

      {accesos.length > 0 && !esGerencia && (
        <div className="pg-accesos">
          {accesos.map(({ ruta, etiqueta, Icono }) => (
            <button key={ruta} type="button" className="pg-acceso" onClick={() => navigate(ruta)}>
              <Icono /> {etiqueta} <FaChevronRight className="pg-acceso-flecha" />
            </button>
          ))}
        </div>
      )}

      <section className="pg-seccion">
        <div className="pg-seccion-cabecera">
          <div>
            <h2><FaBell /> Alertas sin atender</h2>
            <p>Lo último que necesita atención en el pañol.</p>
          </div>
          {puedeVerAlertas && operativo.alertas_abiertas > 0 && (
            <button type="button" className="pg-boton" onClick={() => navigate('/alertas')}>
              Ver las {operativo.alertas_abiertas} <FaChevronRight />
            </button>
          )}
        </div>

        {operativo.alertas_recientes.length === 0 ? (
          <Vacio>Todo en orden: no hay alertas pendientes.</Vacio>
        ) : (
          <ul className="pg-lista">
            {operativo.alertas_recientes.map((a) => (
              <li key={a.id} className="pg-lista-item">
                <div className="pg-lista-linea">
                  <span className={`pg-pill pg-pill-${tonoAlerta(a.tipo_alerta)}`}><span className="pg-punto" />{a.tipo_nombre}</span>
                  <span className="pg-suave pg-num">{haceCuanto(a.fecha_alerta)}</span>
                </div>
                <div className="pg-lista-detalle">{a.mensaje}</div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {esGerencia && (
      <>
      {/* ============ BUSCADOR ============ */}
      <form className="pg-buscador" onSubmit={ejecutarBusqueda}>
        <FaSearch className="pg-buscador-icono" />
        <input
          type="text"
          className="pg-buscador-input"
          placeholder="Busca un producto (cascos, guantes…)"
          value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)}
        />
        <button
          type="submit"
          className="pg-boton pg-boton-primario pg-buscador-boton"
          disabled={busquedaLoading || !busqueda.trim()}
          aria-label="Buscar"
        >
          <FaSearch className="pg-solo-movil" />
          <span className="pg-solo-escritorio">{busquedaLoading ? 'Buscando…' : 'Buscar'}</span>
        </button>
      </form>

      {busquedaError && <div className="pg-aviso pg-aviso-error"><FaExclamationTriangle /> {busquedaError}</div>}

      {busquedaResultado && !busquedaError && (
        <div className="pg-resultados">
          {!busquedaResultado.confiable || (busquedaResultado.resultados || []).length === 0 ? (
            <div className="pg-aviso"><FaInfoCircle /> {busquedaResultado.motivo || 'Sin resultados para esa búsqueda.'}</div>
          ) : (
            busquedaResultado.resultados.map((r) => (
              <div key={r.inventario_id} className="pg-resultado">
                <div className="pg-resultado-nombre">
                  {r.producto_nombre}
                  {r.necesita_reposicion && <span className="pg-pill pg-pill-ambar">Bajo el mínimo</span>}
                </div>
                <div className="pg-resultado-datos">
                  <span><strong className="pg-num">{entero(r.stock_actual)}</strong> en stock</span>
                  <span><strong className="pg-num">{r.consumo_mensual_estimado}</strong> al mes</span>
                  <span>{r.bodega_nombre}</span>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* ============ ¿QUÉ HAY QUE COMPRAR? ============ */}
      <section className="pg-seccion">
        <div className="pg-seccion-cabecera">
          <div>
            <h2><FaShoppingCart /> ¿Qué hay que comprar?</h2>
            <p>Productos que conviene pedir ahora para no quedarse sin stock en faena.</p>
          </div>
          {recomendaciones.length > 0 && (
            <span className="pg-contador">{pluralizar(recomendaciones.length, 'producto', 'productos')}</span>
          )}
        </div>

        {recomendaciones.length === 0 ? (
          <Vacio>Todo en orden: no hay que comprar nada por ahora.</Vacio>
        ) : (
          <>
          {/* En celular, cada compra en dos líneas en vez de una tarjeta de 5 filas. */}
          <ul className="pg-lista pg-solo-movil">
            {recomendaciones.slice(0, 8).map((r) => {
              const urgencia = textoUrgencia(r.probabilidad_quiebre);
              return (
                <li key={r.inventario_id} className="pg-lista-item">
                  <div className="pg-lista-linea">
                    <span className="pg-fuerte">{r.producto_nombre}</span>
                    <span className={`pg-pill ${urgencia.clase}`}><span className="pg-punto" />{urgencia.texto}</span>
                  </div>
                  <div className="pg-lista-detalle">
                    Pedir <strong className="pg-num">{r.cantidad_sugerida} un.</strong> antes del{' '}
                    <strong className="pg-num">{formatearFecha(r.fecha_sugerida_pedido)}</strong> · {r.bodega_nombre}
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="pg-tabla-contenedor pg-solo-escritorio">
            <table className="pg-tabla">
              <thead>
                <tr>
                  <th>Producto</th>
                  <th>Bodega</th>
                  <th>Pedir antes del</th>
                  <th className="pg-der">Cantidad</th>
                  <th className="pg-der">Urgencia</th>
                </tr>
              </thead>
              <tbody>
                {recomendaciones.slice(0, 8).map((r) => {
                  const urgencia = textoUrgencia(r.probabilidad_quiebre);
                  return (
                    <tr key={r.inventario_id}>
                      <td className="pg-fuerte" data-label="Producto">{r.producto_nombre}</td>
                      <td className="pg-suave" data-label="Bodega">{r.bodega_nombre}</td>
                      <td className="pg-num" data-label="Pedir antes del">{formatearFecha(r.fecha_sugerida_pedido)}</td>
                      <td className="pg-num pg-der" data-label="Cantidad">{r.cantidad_sugerida} un.</td>
                      <td className="pg-der" data-label="Urgencia">
                        <span className={`pg-pill ${urgencia.clase}`}><span className="pg-punto" />{urgencia.texto}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}

        <NotaCalculo>Regresión Logística con los días de stock disponibles y el tiempo de entrega del proveedor.</NotaCalculo>
      </section>

      {/* ============ ¿PARA CUÁNTOS DÍAS ALCANZA? ============ */}
      <section className="pg-seccion">
        <div className="pg-seccion-cabecera">
          <div>
            <h2><FaHourglassHalf /> ¿Para cuántos días alcanza el stock?</h2>
            <p>Lo que se agota primero, según el ritmo de consumo de cada producto.</p>
          </div>
          <button type="button" className="pg-boton" onClick={() => navigate('/inventario')}>
            Ver todos <FaChevronRight />
          </button>
        </div>

        {proximosAAgotarse.length === 0 ? (
          <Vacio>No hay productos con consumo reciente para estimar.</Vacio>
        ) : (
          <ul className="pg-duracion">
            {proximosAAgotarse.map((d) => {
              const estado = ESTADO_DURACION[d.estado] || ESTADO_DURACION.ok;
              // Barra: días que quedan sobre una escala de 2 veces la reposición.
              const escala = Math.max(d.tiempo_reposicion_dias * 2, 1);
              const ancho = Math.min(100, Math.round(((d.dias_restantes || 0) / escala) * 100));
              const marca = Math.min(100, Math.round((d.tiempo_reposicion_dias / escala) * 100));
              return (
                <li key={d.inventario_id} className="pg-duracion-item">
                  <div className="pg-lista-linea">
                    <span className="pg-fuerte">{d.producto_nombre}</span>
                    <span className={`pg-pill ${estado.clase}`}><span className="pg-punto" />{estado.texto}</span>
                  </div>
                  <div className={`pg-duracion-barra pg-duracion-${d.estado}`} aria-hidden="true">
                    <span style={{ width: `${ancho}%` }} />
                    <i style={{ left: `${marca}%` }} title="Lo que tarda el proveedor" />
                  </div>
                  <div className="pg-lista-detalle">
                    {d.estado === 'agotado' ? (
                      <>Sin stock · {d.bodega_nombre}</>
                    ) : (
                      <>
                        Alcanza para <strong className="pg-num">{textoDias(d.dias_restantes)}</strong>
                        {d.fecha_agotamiento && <> (hasta el <span className="pg-num">{formatearFecha(d.fecha_agotamiento)}</span>)</>}
                        {' · '}<span className="pg-num">{entero(d.stock_actual)}</span> en stock, salen ~
                        <span className="pg-num">{d.consumo_semanal}</span>/semana · el proveedor tarda{' '}
                        <span className="pg-num">{textoDias(d.tiempo_reposicion_dias)}</span>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        <NotaCalculo>Stock dividido por el consumo diario proyectado con Random Forest (o el promedio de los últimos 30 días si hay poco historial). La marca en la barra es el tiempo de reposición del proveedor.</NotaCalculo>
      </section>

      <div className="pg-dos-columnas">
        {/* ============ ¿CUÁNTO SE VA A CONSUMIR? ============ */}
        <section className="pg-seccion">
          <div className="pg-seccion-cabecera">
            <div>
              <h2><FaChartLine /> ¿Cuánto se va a consumir?</h2>
              <p>
                La próxima semana se esperan unas{' '}
                <strong className="pg-num">{prediccionSemanal.proyeccion_proxima_semana}</strong> unidades
                {!prediccionSemanal.confiable && ' (estimación preliminar)'}.
              </p>
            </div>
          </div>

          <div className="pg-grafico">
            {historico.length === 0 ? (
              <Vacio>Todavía no hay entregas suficientes para graficar.</Vacio>
            ) : (
              <Line data={chartDataHistorico} options={chartOptionsConsumo} />
            )}
          </div>

          {masConsumidos.length > 0 && (
            <ul className="pg-ranking">
              {masConsumidos.map((p, i) => (
                <li key={p.inventario_id}>
                  <span className="pg-ranking-pos">{i + 1}</span>
                  <span className="pg-ranking-nombre">{p.producto_nombre}</span>
                  <span className="pg-num pg-suave">{p.proyeccion_mes} / mes</span>
                </li>
              ))}
            </ul>
          )}

          <NotaCalculo>Regresión Lineal y Random Forest sobre las últimas 12 semanas.</NotaCalculo>
        </section>

        {/* ============ ¿HAY CONSUMOS FUERA DE LO NORMAL? ============ */}
        <section className="pg-seccion">
          <div className="pg-seccion-cabecera">
            <div>
              <h2><FaUserSecret /> ¿Hay consumos fuera de lo normal?</h2>
              <p>Quienes retiraron bastante más que otros de su mismo cargo. Es una señal para revisar, no una acusación.</p>
            </div>
            {anomalias.length > 0 && (
              <span className="pg-contador pg-contador-ambar">{pluralizar(anomalias.length, 'trabajador', 'trabajadores')}</span>
            )}
          </div>

          {anomalias.length === 0 ? (
            <Vacio>Todo en orden: nadie se sale del consumo habitual en los últimos 30 días.</Vacio>
          ) : (
            <ul className="pg-personas">
              {anomalias.map((a) => (
                <li key={`${a.trabajador_id}-${a.inventario_id}`} className="pg-persona">
                  <span className="pg-avatar">{iniciales(a.trabajador_nombre)}</span>
                  <div className="pg-persona-cuerpo">
                    <div className="pg-persona-nombre">
                      {a.trabajador_nombre}
                      {a.cargo && <span className="pg-suave"> · {a.cargo}</span>}
                    </div>
                    <div className="pg-persona-detalle">
                      <strong className="pg-num">{Math.round(a.cantidad_mes)}</strong> unidades en 30 días,
                      sobre todo <strong>{a.producto_nombre}</strong>.
                    </div>
                  </div>
                  {a.impacto_financiero_clp > 0 && (
                    <span className="pg-monto" title="Costo del consumo por sobre lo esperado">
                      {formatearCLP(a.impacto_financiero_clp)}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}

          <NotaCalculo>K-Means agrupa a los trabajadores de cada cargo por su patrón de consumo.</NotaCalculo>
        </section>
      </div>

      {/* ============ ¿DÓNDE ESTÁ EL DINERO? ============ */}
      <section className="pg-seccion">
        <div className="pg-seccion-cabecera">
          <div>
            <h2><FaCoins /> ¿Dónde está el dinero?</h2>
            <p>Cuánto vale lo que hay en bodega y qué productos tienen más stock del necesario.</p>
          </div>
          {valorTotalAbc > 0 && <span className="pg-contador">{formatearCLP(valorTotalAbc)} en total</span>}
        </div>

        {!abcConfiable && abcMotivo && <div className="pg-aviso"><FaInfoCircle /> {abcMotivo}</div>}

        <div className="pg-niveles">
          {[
            { clase: 'A', nombre: 'Alto valor', detalle: 'control estricto', color: 'rojo' },
            { clase: 'B', nombre: 'Valor medio', detalle: 'control normal', color: 'ambar' },
            { clase: 'C', nombre: 'Consumo masivo', detalle: 'despacho ágil', color: 'verde' },
          ].map(({ clase, nombre, detalle, color }) => {
            const valor = Number(resumenAbc[clase]?.valor_stock_clp || 0);
            const porcentaje = valorTotalAbc > 0 ? Math.round((valor / valorTotalAbc) * 100) : 0;
            return (
              <div key={clase} className="pg-nivel">
                <div className="pg-nivel-cabecera">
                  <span className="pg-nivel-nombre">{nombre}</span>
                  <span className="pg-num pg-suave">{porcentaje}%</span>
                </div>
                <div className="pg-nivel-valor pg-num">{formatearCLP(valor)}</div>
                <div className="pg-barra"><span className={`pg-barra-relleno pg-fondo-${color}`} style={{ width: `${porcentaje}%` }} /></div>
                <div className="pg-nivel-detalle">{pluralizar(resumenAbc[clase]?.cantidad || 0, 'producto', 'productos')} · {detalle}</div>
              </div>
            );
          })}
        </div>

        <h3 className="pg-subtitulo-seccion"><FaBoxes /> Exceso de stock <span className="pg-suave">· se podría mover a otra faena o pausar su compra</span></h3>

        {capitalInmovilizado.items.length === 0 ? (
          <Vacio>Sin exceso de stock.</Vacio>
        ) : (
          <>
          <ul className="pg-lista pg-solo-movil">
            {capitalInmovilizado.items.slice(0, 6).map((c) => (
              <li key={c.inventario_id} className="pg-lista-item">
                <div className="pg-lista-linea">
                  <span className="pg-fuerte">{c.producto_nombre}</span>
                  <span className="pg-num pg-fuerte">{formatearCLP(c.capital_inmovilizado_clp)}</span>
                </div>
                <div className="pg-lista-detalle">
                  {c.dias_cobertura_estimados
                    ? <>Alcanza para <strong className="pg-num">{Math.round(c.dias_cobertura_estimados / 30)} meses</strong></>
                    : 'Sin consumo reciente'}
                  {' · '}{c.bodega_nombre}
                </div>
              </li>
            ))}
          </ul>
          <div className="pg-tabla-contenedor pg-solo-escritorio">
            <table className="pg-tabla">
              <thead>
                <tr>
                  <th>Producto</th>
                  <th>Bodega</th>
                  <th className="pg-der">Alcanza para</th>
                  <th className="pg-der">Dinero detenido</th>
                </tr>
              </thead>
              <tbody>
                {capitalInmovilizado.items.slice(0, 6).map((c) => (
                  <tr key={c.inventario_id}>
                    <td className="pg-fuerte" data-label="Producto">{c.producto_nombre}</td>
                    <td className="pg-suave" data-label="Bodega">{c.bodega_nombre}</td>
                    <td className="pg-num pg-der" data-label="Alcanza para">
                      {c.dias_cobertura_estimados ? `${Math.round(c.dias_cobertura_estimados / 30)} meses` : 'Sin consumo reciente'}
                    </td>
                    <td className="pg-num pg-der pg-fuerte" data-label="Dinero detenido">{formatearCLP(c.capital_inmovilizado_clp)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}

        <NotaCalculo>K-Means clasifica el catálogo por precio y rotación (clasificación ABC).</NotaCalculo>
      </section>
      </>
      )}
    </div>
  );
};

export default Dashboard;
