"""Exporta los datos de NexoFaena como un dataset listo para Power BI o Python.

Uso:
    python manage.py exportar_dataset                       # crea ./dataset_nexofaena/
    python manage.py exportar_dataset --salida C:/ruta/dataset

Solo LEE la base de datos: no modifica nada, así que es seguro correrlo
contra producción.

Privacidad (Ley 19.628 / 21.719): el dataset no lleva nombres, RUT, teléfono,
correo, rostro (vector facial), firmas ni coordenadas GPS. Cada trabajador
aparece con un código anónimo (T-001, T-002...) y su cargo y turno, que es
lo que se necesita para analizar el consumo.

Formato: CSV con separador ";" y codificación UTF-8 con BOM (Excel en
español y Power BI lo abren directo, con tildes y ñ correctas). Fechas en
hora de Chile.
"""
import csv
import re
from pathlib import Path

from django.core.management.base import BaseCommand
from django.utils import timezone

from nexofaena.models.alerta import Alerta
from nexofaena.models.auditoria_inventario import DetalleAuditoriaInventario
from nexofaena.models.bodega import Bodega
from nexofaena.models.entrega import DetalleEntregaEPP
from nexofaena.models.inventario import Inventario
from nexofaena.models.movimiento_inventario import MovimientoInventario
from nexofaena.models.trabajador import Trabajador

# "Casco de seguridad — EPP, uso operacional en faena." -> "EPP"
CATEGORIA_EN_DESCRIPCION = re.compile(r"—\s*([^,]+),")

DICCIONARIO = """# Dataset NexoFaena SGI

Datos de la operación del pañol (bodega de EPP y herramientas) de una
contratista minera, exportados desde NexoFaena SGI.

- Exportado: {fecha}
- Período: {desde} a {hasta}
- Separador `;`, codificación UTF-8, fechas en hora de Chile (America/Santiago).
- Los datos de trabajadores están **anonimizados**: sin nombre, RUT, contacto,
  rostro ni GPS. Cada uno se identifica con un código (`T-001`).

> Nota: el historial corresponde a una simulación realista de la operación de
> RentaMaq (2 bodegas, ~40 trabajadores, ~4 meses), generada para validar el
> sistema antes del piloto. Al usarlo en un informe hay que declararlo así.

## Modelo sugerido para Power BI (estrella)

Tablas de hechos (lo que pasó): `entregas_detalle`, `movimientos`,
`alertas`, `conteos_ciclicos`.
Dimensiones (quién / qué / dónde): `productos`, `trabajadores`, `bodegas`.

Relaciones:
- `entregas_detalle[producto_id]` → `productos[producto_id]`
- `entregas_detalle[trabajador_id]` → `trabajadores[trabajador_id]`
- `entregas_detalle[bodega_id]` → `bodegas[bodega_id]`
- `movimientos[producto_id]`, `alertas[producto_id]`, `conteos_ciclicos[producto_id]` → `productos`
- `movimientos[bodega_id]`, `alertas[bodega_id]`, `conteos_ciclicos[bodega_id]` → `bodegas`
- `movimientos[trabajador_id]` → `trabajadores`
- `productos[bodega_id]` → `bodegas`

Para analizar por fecha, crea en Power BI una tabla calendario y relaciónala
con la columna `fecha` de cada tabla de hechos.

## Tablas y columnas

### bodegas.csv
| Columna | Descripción |
|---|---|
| bodega_id | Identificador |
| codigo | Código de la bodega (BOD-CEN, BOD-RES) |
| nombre | Nombre |
| tipo | CENTRAL (atiende al trabajador) o RESERVA (respaldo) |

### productos.csv — una fila por producto en cada bodega
| Columna | Descripción |
|---|---|
| producto_id | Identificador (un mismo producto en otra bodega tiene otro id) |
| codigo | Código SKU (RM-0001…) |
| nombre, categoria, marca, modelo | Descripción del producto (categoría: EPP, Herramientas, Oficina…) |
| unidad_medida | UN, PAR o CAJA |
| bodega_id | Bodega donde está |
| stock_actual, stock_minimo, stock_maximo | Unidades al momento de exportar |
| precio_unitario_clp | Precio de costo/reposición por unidad (CLP) |
| valor_stock_clp | stock_actual × precio_unitario_clp |
| es_devolutivo | Sí = se presta y se devuelve (radios); No = se consume |
| es_activo_critico | Sí = alto valor (un faltante exige firma de supervisor) |
| tiempo_reposicion_dias | Días que tarda el proveedor en reponer |
| vida_util_dias | Vida útil del EPP (vacío = sin control) |
| clasificacion_5s | Clasificación 5S, si se asignó |
| activo | Sí/No |

### trabajadores.csv
| Columna | Descripción |
|---|---|
| trabajador_id | Código anónimo (T-001…) |
| cargo | Cargo u oficio |
| turno_asignado | DIA / NOCHE (si tiene) |
| activo | Sí/No |
| fecha_ingreso | Fecha de ingreso |
| rostro_registrado | Sí = puede usar el kiosco facial |

### entregas_detalle.csv — una fila por producto entregado (tabla principal)
| Columna | Descripción |
|---|---|
| detalle_id, entrega_id | Identificadores (una entrega puede tener varios productos) |
| fecha, hora, dia_semana | Momento de la entrega |
| turno | dia / noche (según la hora) |
| canal | BODEGA (la registra el pañolero) o KIOSCO (autoservicio facial) |
| estado_entrega | Estado de la entrega |
| bodega_id, trabajador_id, producto_id | Dónde, a quién y qué |
| registrado_por_rol | Rol del usuario que la registró |
| cantidad | Unidades entregadas |
| talla | Talla, si aplica |
| precio_unitario_clp, subtotal_clp | Valor al momento de entregar |
| es_devolutivo | Si el producto se debe devolver |
| devuelto, fecha_devolucion, estado_devolucion | Devolución de equipos (OPERATIVA / DAÑADA) |
| codigo_equipo | Código del equipo prestado (ej. RADIO-007) |
| con_geolocalizacion | Si se registró la ubicación (sin exportar coordenadas) |

### movimientos.csv — cada cambio de stock
| Columna | Descripción |
|---|---|
| movimiento_id | Identificador |
| fecha, hora | Momento |
| tipo_movimiento | INGRESO, SALIDA, AJUSTE, TRASPASO… |
| producto_id, bodega_id | Qué y dónde |
| cantidad | Unidades |
| stock_anterior, stock_posterior | Stock antes y después |
| bodega_destino_id | Para traspasos entre bodegas |
| trabajador_id | Si la salida fue a un trabajador |
| entrega_id | Entrega asociada, si corresponde |
| registrado_por_rol | Rol del responsable |

### alertas.csv
| Columna | Descripción |
|---|---|
| alerta_id | Identificador |
| fecha, hora | Cuándo se generó |
| tipo_alerta, tipo_nombre | Código y nombre (stock crítico, anomalía de consumo, suplantación…) |
| producto_id, bodega_id | Producto y bodega relacionados |
| atendida | Sí = alguien la marcó como leída |
| mensaje | Texto de la alerta |

### conteos_ciclicos.csv — auditorías de inventario (conteo físico vs sistema)
| Columna | Descripción |
|---|---|
| auditoria_id, detalle_id | Identificadores |
| fecha_inicio, fecha_cierre, estado_auditoria | Datos del conteo |
| bodega_id, producto_id | Dónde y qué se contó |
| stock_sistema, stock_fisico | Lo que decía el sistema y lo que se contó |
| diferencia | físico − sistema (negativo = faltante) |
| valor_diferencia_clp | diferencia × precio del producto |
| autorizado_por_supervisor | Si el ajuste necesitó firma de supervisor |
"""


def _si_no(valor):
    return "Sí" if valor else "No"


def _entero(valor):
    return "" if valor is None else int(valor)


def _local(fecha_hora):
    return timezone.localtime(fecha_hora) if fecha_hora else None


def _fecha(fecha_hora):
    local = _local(fecha_hora)
    return local.date().isoformat() if local else ""


def _hora(fecha_hora):
    local = _local(fecha_hora)
    return local.strftime("%H:%M") if local else ""


DIAS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"]


class Command(BaseCommand):
    help = "Exporta un dataset anonimizado (CSV + diccionario) para Power BI o Python. Solo lee."

    def add_arguments(self, parser):
        parser.add_argument("--salida", default="dataset_nexofaena", help="Carpeta donde dejar los archivos.")

    def handle(self, *args, **opciones):
        carpeta = Path(opciones["salida"]).resolve()
        carpeta.mkdir(parents=True, exist_ok=True)

        codigos = {
            pk: f"T-{i:03d}"
            for i, pk in enumerate(Trabajador.objects.order_by("id").values_list("id", flat=True), start=1)
        }
        anonimo = lambda pk: codigos.get(pk, "") if pk else ""  # noqa: E731

        filas = {
            "bodegas": self._bodegas(),
            "productos": self._productos(),
            "trabajadores": self._trabajadores(codigos),
            "entregas_detalle": self._entregas(anonimo),
            "movimientos": self._movimientos(anonimo),
            "alertas": self._alertas(),
            "conteos_ciclicos": self._conteos(),
        }

        for nombre, (encabezado, datos) in filas.items():
            ruta = carpeta / f"{nombre}.csv"
            with open(ruta, "w", encoding="utf-8-sig", newline="") as archivo:
                escritor = csv.writer(archivo, delimiter=";")
                escritor.writerow(encabezado)
                escritor.writerows(datos)
            self.stdout.write(f"  {ruta.name:<24} {len(datos):>6} filas")

        fechas = [f[1] for f in filas["entregas_detalle"][1] if f[1]]
        (carpeta / "LEEME.md").write_text(
            DICCIONARIO.format(
                fecha=timezone.localtime().strftime("%Y-%m-%d %H:%M"),
                desde=min(fechas, default="-"),
                hasta=max(fechas, default="-"),
            ),
            encoding="utf-8",
        )
        self.stdout.write(self.style.SUCCESS(f"\nDataset listo en: {carpeta}"))

    # ------------------------------------------------------------------
    def _bodegas(self):
        return ["bodega_id", "codigo", "nombre", "tipo"], [
            [b.id, b.codigo or "", b.nombre, b.tipo or ""] for b in Bodega.objects.order_by("id")
        ]

    def _productos(self):
        encabezado = [
            "producto_id", "codigo", "nombre", "categoria", "marca", "modelo", "unidad_medida", "bodega_id",
            "stock_actual", "stock_minimo", "stock_maximo", "precio_unitario_clp", "valor_stock_clp",
            "es_devolutivo", "es_activo_critico", "tiempo_reposicion_dias", "vida_util_dias",
            "clasificacion_5s", "activo",
        ]
        datos = []
        for p in Inventario.objects.order_by("id"):
            categoria = CATEGORIA_EN_DESCRIPCION.search(p.descripcion or "")
            datos.append([
                p.id, p.codigo, p.nombre, categoria.group(1).strip() if categoria else "Sin categoría",
                p.marca or "", p.modelo or "", p.unidad_medida, p.bodega_id,
                _entero(p.stock_actual), _entero(p.stock_minimo), _entero(p.stock_maximo),
                _entero(p.precio_unitario), _entero(p.stock_actual * p.precio_unitario),
                _si_no(p.es_devolutivo), _si_no(p.es_activo_critico), p.tiempo_reposicion_dias or "",
                p.vida_util_dias or "", p.get_clasificacion_5s_display() if p.clasificacion_5s else "",
                _si_no(p.estado),
            ])
        return encabezado, datos

    def _trabajadores(self, codigos):
        encabezado = ["trabajador_id", "cargo", "turno_asignado", "activo", "fecha_ingreso", "rostro_registrado"]
        return encabezado, [
            [
                codigos[t.id], t.cargo or "Sin cargo", t.turno or "", _si_no(t.activo),
                t.fecha_ingreso.isoformat() if t.fecha_ingreso else "", _si_no(t.face_enrolado_en),
            ]
            for t in Trabajador.objects.order_by("id").only("id", "cargo", "turno", "activo", "fecha_ingreso", "face_enrolado_en")
        ]

    def _entregas(self, anonimo):
        encabezado = [
            "detalle_id", "fecha", "hora", "dia_semana", "turno", "canal", "estado_entrega", "entrega_id",
            "bodega_id", "trabajador_id", "producto_id", "registrado_por_rol", "cantidad", "talla",
            "precio_unitario_clp", "subtotal_clp", "es_devolutivo", "devuelto", "fecha_devolucion",
            "estado_devolucion", "codigo_equipo", "con_geolocalizacion",
        ]
        detalles = (
            DetalleEntregaEPP.objects
            .select_related("entrega__usuario__rol", "inventario", "unidad_activo")
            .order_by("entrega__fecha_entrega", "id")
        )
        datos = []
        for d in detalles.iterator(chunk_size=2000):
            e = d.entrega
            local = _local(e.fecha_entrega)
            datos.append([
                d.id, _fecha(e.fecha_entrega), _hora(e.fecha_entrega), DIAS[local.weekday()] if local else "",
                e.turno or "", e.canal, e.estado, e.id, e.bodega_id, anonimo(e.trabajador_id), d.inventario_id,
                getattr(getattr(e.usuario, "rol", None), "nombre", "") if e.usuario_id else "",
                _entero(d.cantidad), d.talla or "", _entero(d.precio_unitario),
                _entero(d.cantidad * d.precio_unitario), _si_no(d.inventario.es_devolutivo), _si_no(d.devuelto),
                _fecha(d.fecha_devolucion), d.estado_devolucion or "",
                d.unidad_activo.codigo if d.unidad_activo_id else "", _si_no(e.latitud is not None),
            ])
        return encabezado, datos

    def _movimientos(self, anonimo):
        encabezado = [
            "movimiento_id", "fecha", "hora", "tipo_movimiento", "producto_id", "bodega_id", "cantidad",
            "stock_anterior", "stock_posterior", "bodega_destino_id", "trabajador_id", "entrega_id",
            "registrado_por_rol",
        ]
        movimientos = MovimientoInventario.objects.select_related("usuario__rol").order_by("fecha", "id")
        return encabezado, [
            [
                m.id, _fecha(m.fecha), _hora(m.fecha), m.tipo_movimiento, m.inventario_id, m.bodega_id,
                _entero(m.cantidad), _entero(m.stock_anterior), _entero(m.stock_actual),
                m.bodega_destino_id or "", anonimo(m.trabajador_id), m.entrega_id or "",
                getattr(getattr(m.usuario, "rol", None), "nombre", ""),
            ]
            for m in movimientos.iterator(chunk_size=2000)
        ]

    def _alertas(self):
        encabezado = ["alerta_id", "fecha", "hora", "tipo_alerta", "tipo_nombre", "producto_id", "bodega_id", "atendida", "mensaje"]
        return encabezado, [
            [
                a.id, _fecha(a.fecha_alerta), _hora(a.fecha_alerta), a.tipo_alerta, a.get_tipo_alerta_display(),
                a.inventario_id or "", a.bodega_id or "", _si_no(a.leida), " ".join((a.mensaje or "").split()),
            ]
            for a in Alerta.objects.order_by("fecha_alerta", "id")
        ]

    def _conteos(self):
        encabezado = [
            "auditoria_id", "detalle_id", "fecha_inicio", "fecha_cierre", "estado_auditoria", "bodega_id",
            "producto_id", "stock_sistema", "stock_fisico", "diferencia", "valor_diferencia_clp",
            "autorizado_por_supervisor",
        ]
        detalles = DetalleAuditoriaInventario.objects.select_related("auditoria", "inventario").order_by("auditoria_id", "id")
        return encabezado, [
            [
                d.auditoria_id, d.id, _fecha(d.auditoria.fecha_inicio), _fecha(d.auditoria.fecha_cierre),
                d.auditoria.estado, d.auditoria.bodega_id, d.inventario_id, _entero(d.stock_sistema),
                _entero(d.stock_fisico), _entero(d.diferencia), _entero(d.diferencia * d.inventario.precio_unitario),
                _si_no(d.auditoria.autorizado_por_id),
            ]
            for d in detalles
        ]
