"""Pantallas del día a día del pañol: inicio, ficha del trabajador, recepción
de mercadería y conteo del día."""
from datetime import timedelta

from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import Count, F, Q, Sum
from django.utils import timezone

from nexofaena.models.alerta import Alerta, TipoAlerta
from nexofaena.models.auditoria_inventario import AuditoriaInventario, DetalleAuditoriaInventario
from nexofaena.models.bodega import Bodega
from nexofaena.models.entrega import DetalleEntregaEPP, EntregaEPP
from nexofaena.models.inventario import Inventario
from nexofaena.models.movimiento_inventario import MovimientoInventario
from nexofaena.models.recepcion import DetalleRecepcion, RecepcionMercaderia
from nexofaena.services.alerta_service import AlertaService
from nexofaena.services.auditoria_service import AuditoriaInventarioService
from nexofaena.services.dashboard_service import DashboardService
from nexofaena.services.numeros import cantidad_entera

PRODUCTOS_POR_CONTEO = 5
DIAS_SIN_REPETIR_CONTEO = 7
OBSERVACION_CONTEO = "Conteo del día"
MAXIMO_FOTO = 2_000_000  # ~1,5 MB de imagen en base64


def _nombre(trabajador):
    return f"{trabajador.nombres} {trabajador.apellido_paterno}"


def _resumen_items(detalles):
    return ", ".join(
        d.inventario.nombre + (f" ×{int(d.cantidad)}" if d.cantidad > 1 else "") for d in detalles
    )


class InicioService:
    @staticmethod
    def resumen():
        ahora = timezone.now()
        hoy = timezone.localdate()
        prestamos = DetalleEntregaEPP.objects.filter(
            unidad_activo__isnull=False, devuelto=False, entrega__estado="COMPLETADA",
        ).select_related("unidad_activo", "inventario", "entrega__trabajador")
        atrasados = prestamos.filter(devolver_antes_de__lt=ahora).order_by("devolver_antes_de")
        primero = atrasados.first()

        bajo_minimo = Inventario.objects.filter(
            estado=True, stock_minimo__gt=0, stock_actual__lte=F("stock_minimo"),
        ).order_by("stock_actual")
        entregas_hoy = EntregaEPP.objects.filter(estado="COMPLETADA", fecha_entrega__date=hoy).aggregate(
            total=Count("id"), dia=Count("id", filter=Q(turno="dia")), noche=Count("id", filter=Q(turno="noche")),
            sin_firma=Count("id", filter=Q(firma_base64__isnull=True) | Q(firma_base64="")),
        )
        semana = (
            DetalleEntregaEPP.objects
            .filter(entrega__estado="COMPLETADA", entrega__fecha_entrega__date__gt=hoy - timedelta(days=7), unidad_activo__isnull=True)
            .values(nombre=F("inventario__nombre")).annotate(total=Sum("cantidad")).order_by("-total", "nombre")[:5]
        )
        gasto = DetalleEntregaEPP.objects.filter(
            entrega__estado="COMPLETADA", inventario__es_devolutivo=False,
            entrega__fecha_entrega__date__gte=hoy.replace(day=1),
        ).aggregate(total=Sum(F("cantidad") * F("precio_unitario")))["total"] or 0

        central = Bodega.objects.filter(estado=True).order_by("-tipo", "id").filter(tipo="CENTRAL").first() or Bodega.objects.filter(estado=True).first()
        conteo = ConteoService.del_dia(central.id) if central else {"productos": [], "contados": 0}

        return {
            "prestamos_atrasados": {
                "cantidad": atrasados.count(),
                "ejemplo": None if primero is None else {
                    "producto": primero.inventario.nombre, "codigo": primero.unidad_activo.codigo,
                    "trabajador": _nombre(primero.entrega.trabajador), "desde": primero.entrega.fecha_entrega.isoformat(),
                },
            },
            "prestamos_en_terreno": prestamos.count(),
            "bajo_minimo": {"cantidad": bajo_minimo.count(), "nombres": list(bajo_minimo.values_list("nombre", flat=True)[:4])},
            "conteo": {
                "bodega": central.id if central else None, "bodega_nombre": central.nombre if central else "",
                "total": len(conteo["productos"]), "pendientes": len(conteo["productos"]) - conteo["contados"],
            },
            "alertas_abiertas": Alerta.objects.visibles().filter(leida=False).count(),
            "entregas_hoy": entregas_hoy,
            "mas_retirado": [{"nombre": f["nombre"], "total": int(f["total"])} for f in semana],
            "gasto_mes_clp": int(gasto),
            "ultimos": InicioService._ultimos(),
        }

    @staticmethod
    def _ultimos(limite=8):
        filas = []
        entregas = (
            EntregaEPP.objects.select_related("trabajador").prefetch_related("detalles__inventario").defer("firma_base64")
            .order_by("-fecha_entrega")[:limite]
        )
        for e in entregas:
            detalles = list(e.detalles.all())
            presta = [bool(d.unidad_activo_id) for d in detalles]
            tipo = "Préstamo" if presta and all(presta) else "Entrega + préstamo" if any(presta) else "Entrega"
            filas.append({"clave": f"e{e.id}", "fecha": e.fecha_entrega, "quien": _nombre(e.trabajador), "que": _resumen_items(detalles), "tipo": tipo, "entrega": e.id})
        devoluciones = (
            DetalleEntregaEPP.objects.filter(devuelto=True, fecha_devolucion__isnull=False)
            .select_related("entrega__trabajador", "inventario", "unidad_activo").order_by("-fecha_devolucion")[:limite]
        )
        for d in devoluciones:
            codigo = f" {d.unidad_activo.codigo}" if d.unidad_activo else ""
            filas.append({"clave": f"d{d.id}", "fecha": d.fecha_devolucion, "quien": _nombre(d.entrega.trabajador), "que": d.inventario.nombre + codigo, "tipo": "Devolución", "entrega": d.entrega_id})
        for r in RecepcionMercaderia.objects.select_related("usuario").defer("foto_guia").annotate(n=Count("detalles"))[:limite]:
            filas.append({"clave": f"r{r.id}", "fecha": r.fecha, "quien": r.usuario.username, "que": f"Guía N° {r.numero_guia} · {r.n} producto(s)", "tipo": "Recepción", "recepcion": r.id})
        filas.sort(key=lambda f: f["fecha"], reverse=True)
        return [{**f, "fecha": f["fecha"].isoformat()} for f in filas[:limite]]


class FichaService:
    @staticmethod
    def de(trabajador):
        """Lo que tiene en su poder y lo que retiró antes de que se cumpliera
        su vida útil (para avisar si lo repite)."""
        ahora = timezone.now()
        detalles = DetalleEntregaEPP.objects.filter(
            entrega__trabajador=trabajador, entrega__estado="COMPLETADA",
        ).select_related("inventario", "unidad_activo", "entrega")

        recientes = {}
        for d in detalles.filter(unidad_activo__isnull=True, inventario__vida_util_dias__gt=0).order_by("entrega__fecha_entrega"):
            dias = (timezone.localdate() - timezone.localtime(d.entrega.fecha_entrega).date()).days
            if dias < d.inventario.vida_util_dias:
                recientes[d.inventario.nombre] = {"hace_dias": dias, "dura_dias": d.inventario.vida_util_dias}

        consumo = detalles.filter(unidad_activo__isnull=True, entrega__fecha_entrega__gte=ahora - timedelta(days=30)).aggregate(t=Sum("cantidad"))["t"] or 0
        return {
            "en_su_poder": [
                {
                    "detalle": d.id, "producto": d.inventario.nombre, "codigo": d.unidad_activo.codigo,
                    "desde": d.entrega.fecha_entrega.isoformat(),
                    "devolver_antes_de": d.devolver_antes_de.isoformat() if d.devolver_antes_de else None,
                    "atrasado": bool(d.devolver_antes_de and d.devolver_antes_de < ahora),
                }
                for d in detalles.filter(unidad_activo__isnull=False, devuelto=False)
            ],
            "recientes": recientes,
            "unidades_30_dias": int(consumo),
        }


class RecepcionService:
    @staticmethod
    @transaction.atomic
    def registrar(*, bodega_id, usuario, numero_guia, proveedor, foto_guia, detalles):
        numero_guia, proveedor = str(numero_guia or "").strip()[:40], str(proveedor or "").strip()[:120]
        if not numero_guia or not proveedor:
            raise ValidationError("Escribe el número de guía y el proveedor.")
        if not isinstance(detalles, list) or not detalles:
            raise ValidationError("Agrega al menos un producto de la guía.")
        foto_guia = foto_guia or ""
        if foto_guia and (not str(foto_guia).startswith(("data:image/jpeg;base64,", "data:image/png;base64,")) or len(foto_guia) > MAXIMO_FOTO):
            raise ValidationError("La foto de la guía no es válida o pesa demasiado.")
        bodega = Bodega.objects.filter(id=bodega_id, estado=True).first()
        if bodega is None:
            raise ValidationError("Elige la bodega.")
        if RecepcionMercaderia.objects.filter(numero_guia__iexact=numero_guia, proveedor__iexact=proveedor).exists():
            raise ValidationError(f"La guía {numero_guia} de {proveedor} ya fue ingresada.")

        recepcion = RecepcionMercaderia.objects.create(
            bodega=bodega, usuario=usuario, numero_guia=numero_guia, proveedor=proveedor, foto_guia=foto_guia,
        )
        faltantes, vistos = [], set()
        for item in detalles:
            try:
                guia, recibida = cantidad_entera(item.get("cantidad_guia")), cantidad_entera(item.get("cantidad_recibida"))
            except (ValueError, AttributeError):
                raise ValidationError("Las cantidades deben ser números enteros.")
            producto = Inventario.objects.select_for_update().filter(id=item.get("inventario"), bodega=bodega).first()
            if producto is None or producto.id in vistos:
                raise ValidationError("Hay un producto repetido o que no es de esta bodega.")
            if producto.es_devolutivo:
                raise ValidationError(f"{producto.nombre} se controla por unidad: agrega cada una desde Stock.")
            if guia <= 0 or recibida < 0:
                raise ValidationError(f"Revisa las cantidades de {producto.nombre}.")
            vistos.add(producto.id)

            DetalleRecepcion.objects.create(recepcion=recepcion, inventario=producto, cantidad_guia=guia, cantidad_recibida=recibida)
            if recibida < guia:
                faltantes.append(f"{int(guia - recibida)} de {producto.nombre}")
            if recibida > 0:
                anterior = producto.stock_actual
                producto.stock_actual = anterior + recibida
                producto.save(update_fields=["stock_actual"])
                MovimientoInventario.objects.create(
                    usuario=usuario, bodega=bodega, inventario=producto, tipo_movimiento="INGRESO", cantidad=recibida,
                    stock_anterior=anterior, stock_actual=producto.stock_actual,
                    observacion=f"Guía de despacho {numero_guia} - {proveedor}",
                )
                AlertaService.verificar_stock_producto(producto)

        if faltantes:
            Alerta.objects.create(
                bodega=bodega, tipo_alerta=TipoAlerta.SISTEMA,
                mensaje=f"Guía {numero_guia} de {proveedor} llegó incompleta. Faltaron: {', '.join(faltantes)}. Reclamar al proveedor.",
            )
        DashboardService.invalidar_cache()
        return recepcion, faltantes


class ConteoService:
    @staticmethod
    def _conteos_de_hoy(bodega_id):
        return DetalleAuditoriaInventario.objects.filter(
            auditoria__bodega_id=bodega_id, auditoria__observacion=OBSERVACION_CONTEO,
            auditoria__fecha_inicio__date=timezone.localdate(),
        )

    @staticmethod
    def del_dia(bodega_id):
        """Los productos de hoy: los que más se movieron en 30 días y no se
        contaron en la última semana. Se calcula con datos hasta ayer, así la
        lista no cambia durante el día. A propósito no incluye el stock."""
        hoy = timezone.localdate()
        contados_hace_poco = DetalleAuditoriaInventario.objects.filter(
            auditoria__bodega_id=bodega_id, auditoria__fecha_inicio__date__lt=hoy,
            auditoria__fecha_inicio__date__gte=hoy - timedelta(days=DIAS_SIN_REPETIR_CONTEO),
        ).exclude(auditoria__estado="ANULADA").values("inventario_id")
        elegidos = (
            Inventario.objects.filter(bodega_id=bodega_id, estado=True, es_devolutivo=False)
            .exclude(id__in=contados_hace_poco)
            .annotate(salidas=Sum("movimientoinventario__cantidad", filter=Q(
                movimientoinventario__tipo_movimiento="SALIDA", movimientoinventario__fecha__date__lt=hoy,
                movimientoinventario__fecha__date__gte=hoy - timedelta(days=30),
            )))
            .order_by(F("salidas").desc(nulls_last=True), "id")[:PRODUCTOS_POR_CONTEO]
        )
        ya = set(ConteoService._conteos_de_hoy(bodega_id).values_list("inventario_id", flat=True))
        productos = [
            {
                "id": p.id, "nombre": p.nombre, "codigo": p.codigo, "ubicacion": p.ubicacion or "", "unidad": p.unidad_medida,
                "motivo": "Es de alto valor" if p.es_activo_critico else "Se mueve mucho" if p.salidas else "Hace tiempo que no se cuenta",
                "contado": p.id in ya,
            }
            for p in elegidos
        ]
        contados = sum(1 for p in productos if p["contado"])
        return {
            "productos": productos, "contados": contados,
            # Las diferencias se muestran recién al terminar: el conteo es a ciegas.
            "resultado": ConteoService._resultado(bodega_id) if productos and contados == len(productos) else None,
        }

    @staticmethod
    def _resultado(bodega_id):
        detalles = list(ConteoService._conteos_de_hoy(bodega_id).select_related("inventario", "auditoria").order_by("id"))
        por_ajustar = [d for d in detalles if d.auditoria.estado == "CERRADA"]
        return {
            # Auditoría que un encargado puede aplicar al stock, si hay algo que corregir.
            "auditoria": por_ajustar[0].auditoria_id if any(d.diferencia for d in por_ajustar) else None,
            "requiere_firma": any(AuditoriaInventarioService._es_descuadre_critico(d) for d in por_ajustar),
            "filas": [{
                "producto": d.inventario.nombre, "sistema": int(d.stock_sistema), "contado": int(d.stock_fisico),
                "diferencia": int(d.diferencia), "valor_clp": int(d.diferencia * d.inventario.precio_unitario),
            } for d in detalles],
        }

    @staticmethod
    @transaction.atomic
    def registrar(*, bodega_id, inventario_id, cantidad, usuario):
        try:
            fisico = cantidad_entera(cantidad)
        except ValueError:
            raise ValidationError("La cantidad debe ser un número entero.")
        if fisico < 0:
            raise ValidationError("La cantidad no puede ser negativa.")
        producto = Inventario.objects.select_for_update().filter(id=inventario_id, bodega_id=bodega_id, estado=True).first()
        if producto is None:
            raise ValidationError("El producto no es de esta bodega.")
        if ConteoService._conteos_de_hoy(bodega_id).filter(inventario=producto).exists():
            raise ValidationError("Ese producto ya se contó hoy.")

        # Queda como una auditoría CERRADA: el ajuste de stock lo autoriza
        # después un encargado, igual que en el conteo completo.
        auditoria = AuditoriaInventario.objects.filter(
            bodega_id=bodega_id, observacion=OBSERVACION_CONTEO, estado="CERRADA", fecha_inicio__date=timezone.localdate(),
        ).first() or AuditoriaInventario.objects.create(
            bodega_id=bodega_id, usuario=usuario, observacion=OBSERVACION_CONTEO, estado="CERRADA", fecha_cierre=timezone.now(),
        )
        return DetalleAuditoriaInventario.objects.create(
            auditoria=auditoria, inventario=producto, stock_sistema=producto.stock_actual,
            stock_fisico=fisico, diferencia=fisico - producto.stock_actual,
        )
