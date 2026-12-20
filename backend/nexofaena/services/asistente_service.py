"""Asistente del pañol: responde preguntas escritas con los datos del sistema.

No es un modelo de lenguaje: reconoce la intención por palabras clave, y el
producto con el mismo buscador semántico (TF-IDF) que ya existía. Por eso
nunca inventa: si no entiende, lo dice y sugiere qué preguntar.
"""
import re
from datetime import timedelta

from django.db.models import Sum
from django.utils import timezone

from nexofaena.models.alerta import Alerta
from nexofaena.models.entrega import DetalleEntregaEPP, EntregaEPP
from nexofaena.models.inventario import Inventario
from nexofaena.models.trabajador import Trabajador
from nexofaena.models.unidad_activo import UnidadActivo
from nexofaena.services.dashboard_service import DashboardService
from nexofaena.services.importacion_service import _clave
from nexofaena.services.ml_service import MLService
from nexofaena.services.numeros import redondear
from nexofaena.services.rut import normalizar_rut

SUGERENCIAS = ["¿Qué hay que comprar?", "¿Quién tiene radios?", "¿Cuántos cascos quedan?", "¿Qué está atrasado?", "¿Cuántas entregas hubo hoy?"]
MAXIMO = 6

# Palabras de la pregunta que no ayudan a encontrar el producto.
RUIDO = set(
    "a al alcanza alcanzan alguien ayer buenas bodega comprar cuando cuanta cuantas cuanto cuantos de del devolver dias donde dura duran el en entrego "
    "entregado entregaron esta estan falta faltan fue ha han hay hoy la las le les lleva llevo lo los me mes mi necesito nos para pedir por precio "
    "puedes que queda quedan quien quienes quiero retirado retiraron retiro sabe saber saca saco se semana sin sobre stock tenemos tengo tiene tienen "
    "tienes un una unidades unos y ya cual cuales decir dime dame ver muestrame hola porfa favor persona personas trabajador trabajadores prestado "
    "hubo hubieron total prestada prestados prestamo prestamos uso usa usan ultimo ultimos ultima ultimas vez".split()
)


def _nombre(t):
    return f"{t.nombres} {t.apellido_paterno}"


def _cuando(fecha):
    local, hoy = timezone.localtime(fecha), timezone.localdate()
    dias = (hoy - local.date()).days
    dia = {0: "hoy", 1: "ayer", -1: "mañana"}.get(dias) or f"{local:%d-%m}"
    return f"{dia} {local:%H:%M}"


def _r(texto, items=None, ir=None, sugerencias=None):
    """items: [{titulo, detalle}] · ir: {texto, ruta} para abrir la pantalla."""
    return {"texto": texto, "items": items or [], "ir": ir, "sugerencias": sugerencias or []}


class AsistenteService:
    @staticmethod
    def responder(pregunta):
        pregunta = " ".join(str(pregunta or "").split())[:200]
        q = _clave(pregunta)
        palabras = set(q.split())
        if not palabras:
            return AsistenteService._ayuda()

        def dice(*raices):
            return any(p.startswith(r) for p in palabras for r in raices)

        if palabras <= {"hola", "buenas", "buenos", "dias", "tardes", "noches", "ayuda", "que", "puedes", "hacer", "gracias", "ok", "menu"}:
            return _r("¡De nada!") if "gracias" in palabras else AsistenteService._ayuda()

        # Alguien en particular: por RUT o por nombre.
        rut = re.search(r"\d{1,2}\.?\d{3}\.?\d{3}-?[\dkK]\b", pregunta)
        if rut:
            persona = Trabajador.objects.filter(rut__iexact=normalizar_rut(rut.group())).first()
            return AsistenteService._persona([persona]) if persona else _r(f"No hay nadie registrado con el RUT {rut.group()}.")

        # Un equipo por su código: "RADIO-007", "radio 7".
        codigo = re.search(r"\b([a-záéíóúñ]+)[\s-]*0*(\d{1,4})\b", pregunta, re.I)
        if codigo:
            unidad = UnidadActivo.objects.filter(codigo__iregex=rf"^{re.escape(codigo.group(1))}-?0*{codigo.group(2)}$").first()
            if unidad:
                return AsistenteService._equipo(unidad)

        personas = AsistenteService._buscar_personas(palabras)
        if personas:
            return AsistenteService._persona(personas)

        if dice("atrasad", "vencid") or (dice("devol") and not dice("cuant")):
            return AsistenteService._prestamos(solo_atrasados=True)
        producto = " ".join(p for p in q.split() if p not in RUIDO)
        if dice("quien") and dice("tien", "prest", "anda"):
            return AsistenteService._prestamos(filtro=producto)
        if dice("quien") and dice("retir", "sac", "llev"):
            return AsistenteService._quien_retiro(producto, palabras)
        if dice("entrega", "retiro") and not producto.replace("entregas", "").replace("entrega", "").strip():
            return AsistenteService._entregas(palabras)
        if dice("alerta", "aviso"):
            return AsistenteService._alertas()
        if dice("compr", "ped", "repon", "agot", "acab", "minimo", "falt") and not AsistenteService._productos(producto):
            return AsistenteService._comprar()
        if "mas" in palabras and dice("retir", "us", "consum", "sal", "entreg", "ped"):
            return AsistenteService._mas_retirado()
        if dice("prestam", "prestad"):
            return AsistenteService._prestamos()
        return AsistenteService._producto(producto)

    # ------------------------------------------------------------------
    @staticmethod
    def _ayuda():
        return _r("Pregúntame por un producto, una persona o un equipo. Respondo con los datos del sistema al momento. Por ejemplo:", sugerencias=SUGERENCIAS)

    @staticmethod
    def _buscar_personas(palabras):
        """Coincide por apellido, o por nombre y apellido si hay más de una."""
        candidatos = []
        for t in Trabajador.objects.filter(activo=True):
            nombres, apellidos = set(_clave(t.nombres).split()), set(_clave(f"{t.apellido_paterno} {t.apellido_materno or ''}").split())
            en_apellido, en_nombre = bool(apellidos & palabras), bool(nombres & palabras)
            if en_apellido or en_nombre:
                candidatos.append((2 * en_apellido + en_nombre, t))
        if not candidatos:
            return []
        mejor = max(c for c, _ in candidatos)
        return [t for c, t in candidatos if c == mejor]

    @staticmethod
    def _persona(personas):
        if len(personas) > 1:
            return _r(
                f"Hay {len(personas)} personas que coinciden. ¿Cuál?", [{"titulo": _nombre(t), "detalle": t.cargo} for t in personas[:MAXIMO]],
                sugerencias=[f"¿Qué tiene {_nombre(t)}?" for t in personas[:4]],
            )
        t = personas[0]
        detalles = DetalleEntregaEPP.objects.filter(entrega__trabajador=t, entrega__estado="COMPLETADA").select_related("inventario", "unidad_activo", "entrega")
        debe = detalles.filter(unidad_activo__isnull=False, devuelto=False)
        ultimas = detalles.filter(unidad_activo__isnull=True).order_by("-entrega__fecha_entrega")[:5]
        items = [{"titulo": f"Tiene {d.inventario.nombre} {d.unidad_activo.codigo}", "detalle": f"desde {_cuando(d.entrega.fecha_entrega)}"} for d in debe]
        items += [{"titulo": f"{int(d.cantidad)} × {d.inventario.nombre}", "detalle": f"retiró {_cuando(d.entrega.fecha_entrega)}"} for d in ultimas]
        estado = f"debe devolver {len(debe)} equipo(s)" if debe else "no debe devolver nada"
        return _r(f"{_nombre(t)} ({t.cargo}) {estado}." + (" Lo último que retiró:" if ultimas else " Todavía no ha retirado nada."), items, {"texto": "Abrir su ficha", "ruta": f"/personas/{t.id}"})

    @staticmethod
    def _equipo(unidad):
        codigo = unidad.codigo
        prestamo = unidad.entregas_detalle.select_related("entrega__trabajador").order_by("-entrega__fecha_entrega").first()
        quien = _nombre(prestamo.entrega.trabajador) if prestamo else ""
        if prestamo is None or prestamo.devuelto:
            estado = {"DISPONIBLE": "está en bodega", "EN_MANTENCION": "está en mantención", "DE_BAJA": "está de baja"}.get(unidad.estado, "no está prestado")
            historia = f"El último en usarlo fue {quien}, {_cuando(prestamo.entrega.fecha_entrega)}." if prestamo else "Todavía no se ha prestado."
            return _r(f"{codigo} {estado}. {historia}")
        plazo = f" Debe devolverlo {_cuando(prestamo.devolver_antes_de)}." if prestamo.devolver_antes_de else ""
        return _r(f"{codigo} lo tiene {quien} desde {_cuando(prestamo.entrega.fecha_entrega)}.{plazo}", ir={"texto": "Ver préstamos", "ruta": "/prestamos"})

    @staticmethod
    def _prestamos(filtro="", solo_atrasados=False):
        prestamos = DetalleEntregaEPP.objects.filter(
            unidad_activo__isnull=False, devuelto=False, entrega__estado="COMPLETADA",
        ).select_related("unidad_activo", "inventario", "entrega__trabajador").order_by("devolver_antes_de")
        if solo_atrasados:
            prestamos = prestamos.filter(devolver_antes_de__lt=timezone.now())
        raices = [p.rstrip("s") for p in filtro.split() if len(p) > 2]
        if raices:
            propios = [d for d in prestamos if any(r in _clave(d.inventario.nombre) for r in raices)]
            if not propios and not any(r in _clave(n) for r in raices for n in Inventario.objects.filter(es_devolutivo=True).values_list("nombre", flat=True)):
                return _r(f"No encontré un equipo prestable que se llame \"{filtro}\".", sugerencias=["¿Qué está prestado?", "¿Qué está atrasado?"])
            prestamos = propios
        lista = list(prestamos)
        if not lista:
            return _r("Nada atrasado: todo volvió a tiempo." if solo_atrasados else "No hay equipos prestados en este momento.")
        texto = f"{len(lista)} equipo(s) que ya debían haber vuelto:" if solo_atrasados else f"{len(lista)} equipo(s) en terreno:"
        return _r(texto, [{"titulo": f"{d.unidad_activo.codigo} · {_nombre(d.entrega.trabajador)}", "detalle": f"{d.inventario.nombre}, desde {_cuando(d.entrega.fecha_entrega)}"} for d in lista[:MAXIMO]], {"texto": "Ver préstamos", "ruta": "/prestamos"})

    @staticmethod
    def _rango(palabras):
        hoy = timezone.localdate()
        if "ayer" in palabras:
            return hoy - timedelta(days=1), hoy - timedelta(days=1), "ayer"
        if "semana" in palabras:
            return hoy - timedelta(days=6), hoy, "en los últimos 7 días"
        if "mes" in palabras:
            return hoy.replace(day=1), hoy, "este mes"
        return hoy, hoy, "hoy"

    @staticmethod
    def _entregas(palabras):
        desde, hasta, texto = AsistenteService._rango(palabras)
        entregas = EntregaEPP.objects.filter(estado="COMPLETADA", fecha_entrega__date__range=(desde, hasta))
        total = entregas.count()
        if not total:
            return _r(f"No hay entregas registradas {texto}.", sugerencias=["¿Cuántas entregas hubo esta semana?"])
        dia = entregas.filter(turno="dia").count()
        unidades = DetalleEntregaEPP.objects.filter(entrega__in=entregas, unidad_activo__isnull=True).aggregate(t=Sum("cantidad"))["t"] or 0
        return _r(f"Hubo {total} entrega(s) {texto}: {dia} en turno de día y {total - dia} de noche. Salieron {int(unidades)} unidades.")

    @staticmethod
    def _quien_retiro(consulta, palabras):
        productos = AsistenteService._productos(consulta)
        if not productos:
            return _r("¿Qué producto? Por ejemplo: \"¿quién retiró guantes hoy?\"")
        desde, hasta, texto = AsistenteService._rango(palabras)
        if not palabras & {"hoy", "ayer", "semana", "mes"}:
            desde, texto = hasta - timedelta(days=6), "en los últimos 7 días"
        filas = DetalleEntregaEPP.objects.filter(
            inventario__nombre__in=[p["producto_nombre"] for p in productos], entrega__estado="COMPLETADA", entrega__fecha_entrega__date__range=(desde, hasta),
        ).select_related("inventario", "entrega__trabajador").order_by("-entrega__fecha_entrega")
        total = filas.count()
        if not total:
            return _r(f"Nadie retiró {productos[0]['producto_nombre'].lower()} {texto}.")
        return _r(f"{total} retiro(s) {texto}. Los últimos:", [{"titulo": f"{_nombre(d.entrega.trabajador)} · {int(d.cantidad)} × {d.inventario.nombre}", "detalle": _cuando(d.entrega.fecha_entrega)} for d in filas[:MAXIMO]])

    @staticmethod
    def _alertas():
        abiertas = Alerta.objects.visibles().filter(leida=False).order_by("-fecha_alerta")
        total = abiertas.count()
        if not total:
            return _r("No hay alertas sin atender.")
        return _r(f"{total} alerta(s) sin atender:", [{"titulo": a.get_tipo_alerta_display(), "detalle": a.mensaje} for a in abiertas[:4]], {"texto": "Ver alertas", "ruta": "/alertas"})

    @staticmethod
    def _comprar():
        sugeridas = DashboardService.obtener_dashboard().get("recomendaciones_reposicion", [])
        if not sugeridas:
            return _r("Por ahora no hay que comprar nada: el stock alcanza hasta que llegue un pedido normal.")
        return _r(
            f"Conviene pedir {len(sugeridas)} producto(s), según el ritmo de consumo:",
            [{"titulo": f"{r['producto_nombre']}: {r['cantidad_sugerida']} unidades", "detalle": f"antes del {r['fecha_sugerida_pedido'][8:10]}-{r['fecha_sugerida_pedido'][5:7]} · {r['bodega_nombre']}"} for r in sugeridas[:MAXIMO]],
            {"texto": "Ver stock", "ruta": "/inventario"},
        )

    @staticmethod
    def _mas_retirado():
        desde = timezone.localdate() - timedelta(days=29)
        filas = DetalleEntregaEPP.objects.filter(
            entrega__estado="COMPLETADA", unidad_activo__isnull=True, entrega__fecha_entrega__date__gte=desde,
        ).values("inventario__nombre").annotate(t=Sum("cantidad")).order_by("-t")[:5]
        if not filas:
            return _r("No hay entregas en los últimos 30 días.")
        return _r("Lo más retirado en los últimos 30 días:", [{"titulo": f["inventario__nombre"], "detalle": f"{int(f['t'])} unidades"} for f in filas])

    @staticmethod
    def _productos(consulta):
        if not consulta:
            return []
        encontrados = MLService.buscar_kpi_por_texto(consulta, top_n=4)["resultados"]
        # Solo los que se parecen casi tanto como el mejor: el resto es ruido.
        return [p for p in encontrados if p["similitud"] >= encontrados[0]["similitud"] * 0.6]

    @staticmethod
    def _producto(consulta):
        encontrados = AsistenteService._productos(consulta)
        if not encontrados:
            return _r("No entendí la pregunta, o no tengo ese dato. Prueba con alguna de estas:", sugerencias=SUGERENCIAS)
        duracion = {d["inventario_id"]: d for d in DashboardService.obtener_duracion_stock()}
        items = []
        for p in encontrados:
            d = duracion.get(p["inventario_id"], {})
            dias = d.get("dias_restantes")
            alcanza = f"alcanza para ~{dias} día(s)" if dias else "sin consumo reciente" if dias is None else "agotado"
            items.append({"titulo": f"{p['producto_nombre']}: {redondear(p['stock_actual'])}", "detalle": f"{p['bodega_nombre']} · {alcanza}"})
        return _r("Esto es lo que hay en stock:", items, {"texto": "Ver stock", "ruta": "/inventario"})
