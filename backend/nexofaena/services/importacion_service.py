"""Carga masiva de trabajadores y productos desde una planilla.

El navegador lee el Excel y envía las filas; aquí se validan todas antes de
guardar. Primero se pide una revisión (no guarda nada) y recién al confirmar
se escribe. Las filas con error se informan y se omiten; las demás entran en
una sola transacción.
"""
import re
import unicodedata
from datetime import date, datetime

from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.db import transaction

from nexofaena.models.bodega import Bodega
from nexofaena.models.inventario import Inventario
from nexofaena.models.movimiento_inventario import MovimientoInventario
from nexofaena.models.trabajador import Trabajador
from nexofaena.services.dashboard_service import DashboardService
from nexofaena.services.numeros import cantidad_entera
from nexofaena.services.rut import normalizar_rut, rut_valido

MAXIMO_FILAS = 2000

# Nombres de columna que se aceptan, además del propio (sin tildes ni signos).
COLUMNAS_TRABAJADOR = {
    "rut": ["rut trabajador", "run", "rut del trabajador"],
    "nombres": ["nombre", "nombres trabajador"],
    "apellido_paterno": ["apellido", "apellidos", "primer apellido"],
    "apellido_materno": ["segundo apellido"],
    "cargo": ["especialidad", "puesto", "oficio"],
    "turno": ["turno asignado"],
    "telefono": ["celular", "fono"],
    "correo": ["correo electronico", "email", "mail"],
    "fecha_ingreso": ["fecha de ingreso", "ingreso"],
    "talla_guantes": ["talla de guantes", "guantes"],
    "talla_calzado": ["talla de calzado", "calzado", "zapatos", "talla zapatos"],
    "talla_ropa": ["talla de ropa", "ropa"],
}
COLUMNAS_PRODUCTO = {
    "codigo": ["sku", "cod", "codigo interno", "codigo producto"],
    "nombre": ["producto", "nombre del producto", "nombre producto", "articulo", "elemento"],
    "categoria": ["familia", "tipo"],
    "marca": [],
    "modelo": [],
    "unidad_medida": ["unidad", "unidad de medida", "um"],
    "stock_actual": ["stock", "cantidad", "stock inicial", "existencia"],
    "stock_minimo": ["minimo", "stock min"],
    "stock_maximo": ["maximo", "stock max"],
    "precio_unitario": ["precio", "precio unitario clp", "costo", "valor"],
    "ubicacion": ["rack", "estante"],
    "vida_util_dias": ["vida util", "vida util dias"],
}


def _clave(texto):
    sin_tildes = unicodedata.normalize("NFD", str(texto or "")).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", " ", sin_tildes.lower()).strip()


def _texto(valor):
    return " ".join(str(valor if valor is not None else "").split())


def _leer(fila, columnas):
    """Fila {encabezado: valor} -> {campo: texto}, solo con las columnas conocidas."""
    por_nombre = {}
    for campo, alias in columnas.items():
        for nombre in [campo, *alias]:
            por_nombre[_clave(nombre)] = campo
    datos = {}
    for encabezado, valor in fila.items():
        campo = por_nombre.get(_clave(encabezado))
        if campo and campo not in datos:
            datos[campo] = _texto(valor)
    return datos


def _fecha(texto):
    for formato in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%d.%m.%Y"):
        try:
            return datetime.strptime(texto[:10], formato).date()
        except ValueError:
            continue
    raise ValidationError(f'La fecha "{texto}" no se entiende: usa día-mes-año.')


def _entero(texto, campo):
    # "$ 15.990" o "1.200": en Chile el punto separa miles.
    limpio = re.sub(r"[$\s]", "", texto)
    if re.fullmatch(r"\d{1,3}(\.\d{3})+", limpio):
        limpio = limpio.replace(".", "")
    try:
        numero = cantidad_entera(limpio)
    except ValueError:
        raise ValidationError(f'{campo}: "{texto}" no es un número entero.')
    if numero < 0 or numero >= 10 ** 9:
        raise ValidationError(f"{campo} debe ser 0 o más.")
    return numero


class ImportacionService:
    @staticmethod
    def importar(tipo, filas, *, usuario, bodega_id=None, confirmar=False):
        if not isinstance(filas, list) or not filas or not all(isinstance(f, dict) for f in filas):
            raise ValidationError("La planilla no tiene filas con datos.")
        if len(filas) > MAXIMO_FILAS:
            raise ValidationError(f"Son demasiadas filas: el máximo por carga es {MAXIMO_FILAS}.")

        if tipo == "trabajadores":
            preparar, obligatorias, columnas = ImportacionService._trabajadores(), ("rut", "nombres", "apellido_paterno", "cargo"), COLUMNAS_TRABAJADOR
        else:
            bodega = Bodega.objects.filter(id=bodega_id, estado=True).first()
            if bodega is None:
                raise ValidationError("Elige la bodega donde están los productos.")
            preparar, obligatorias, columnas = ImportacionService._productos(bodega, usuario), ("nombre",), COLUMNAS_PRODUCTO

        presentes = set().union(*(_leer(f, columnas).keys() for f in filas))
        faltan = [c.replace("_", " ") for c in obligatorias if c not in presentes]
        if faltan:
            raise ValidationError(f"Faltan columnas en la planilla: {', '.join(faltan)}. Descarga la plantilla para ver el formato.")

        resultado, guardados = [], []
        for i, fila in enumerate(filas):
            numero = fila.get("__fila") or i + 2  # la 1 son los encabezados
            datos = _leer(fila, columnas)
            if not any(datos.values()):
                continue
            base = {"fila": numero, "nombre": datos.get("nombre") or f"{datos.get('nombres', '')} {datos.get('apellido_paterno', '')}".strip(), "clave": datos.get("rut") or datos.get("codigo", "")}
            try:
                vacias = [c.replace("_", " ") for c in obligatorias if not datos.get(c)]
                if vacias:
                    raise ValidationError(f"Falta {', '.join(vacias)}.")
                accion, guardar, aviso = preparar(datos)
            except ValidationError as e:
                resultado.append({**base, "accion": "error", "detalle": " ".join(e.messages)})
                continue
            guardados.append(guardar)
            resultado.append({**base, "accion": accion, "detalle": aviso})

        if confirmar and guardados:
            with transaction.atomic():
                for guardar in guardados:
                    guardar()
            DashboardService.invalidar_cache()

        return {
            "guardado": bool(confirmar and guardados),
            "nuevos": sum(r["accion"] == "nuevo" for r in resultado),
            "actualizados": sum(r["accion"] == "actualiza" for r in resultado),
            "errores": sum(r["accion"] == "error" for r in resultado),
            "filas": resultado,
        }

    # ------------------------------------------------------------------
    @staticmethod
    def _largos(modelo, datos):
        for campo, valor in datos.items():
            maximo = modelo._meta.get_field(campo).max_length
            if maximo and isinstance(valor, str) and len(valor) > maximo:
                raise ValidationError(f"{campo.replace('_', ' ')} es demasiado largo (máximo {maximo} letras).")

    @staticmethod
    def _trabajadores():
        existentes = {normalizar_rut(t.rut): t for t in Trabajador.objects.all()}
        vistos = set()

        def preparar(datos):
            rut = normalizar_rut(datos.pop("rut"))
            if not rut_valido(rut):
                raise ValidationError(f"El RUT {rut} no es válido: revisa el dígito verificador.")
            if rut in vistos:
                raise ValidationError(f"El RUT {rut} está repetido en la planilla.")

            campos = {c: v for c, v in datos.items() if v}
            if "turno" in campos:
                turno = _clave(campos["turno"])
                if turno not in ("dia", "noche"):
                    raise ValidationError('Turno debe ser "Día" o "Noche".')
                campos["turno"] = turno
            if "fecha_ingreso" in campos:
                campos["fecha_ingreso"] = _fecha(campos["fecha_ingreso"])
            if "correo" in campos:
                try:
                    validate_email(campos["correo"])
                except ValidationError:
                    raise ValidationError(f'El correo "{campos["correo"]}" no es válido.')
            ImportacionService._largos(Trabajador, campos)
            vistos.add(rut)

            actual = existentes.get(rut)
            if actual is None:
                return "nuevo", lambda: Trabajador.objects.create(rut=rut, **campos), ""

            def actualizar():
                for campo, valor in campos.items():
                    setattr(actual, campo, valor)
                actual.save(update_fields=list(campos))
            return "actualiza", actualizar, "" if actual.activo else "Está inactivo: sigue inactivo."

        return preparar

    @staticmethod
    def _productos(bodega, usuario):
        por_codigo = {p.codigo.upper(): p for p in Inventario.objects.select_related("bodega")}
        por_nombre = {_clave(p.nombre): p for p in por_codigo.values() if p.bodega_id == bodega.id}
        usados = set(por_codigo)
        vistos = set()
        contador = iter(range(1, 10 ** 6))

        def codigo_libre():
            while True:
                codigo = f"P-{next(contador):04d}"
                if codigo not in usados:
                    return codigo

        def preparar(datos):
            nombre, codigo = datos.pop("nombre"), datos.pop("codigo", "").upper()
            actual = por_codigo.get(codigo) if codigo else por_nombre.get(_clave(nombre))
            if actual is not None and actual.bodega_id != bodega.id:
                raise ValidationError(f"El código {codigo} ya se usa en {actual.bodega.nombre} ({actual.nombre}).")
            if actual is None and _clave(nombre) in por_nombre:
                raise ValidationError(f"{nombre} ya existe en {bodega.nombre} con el código {por_nombre[_clave(nombre)].codigo}.")
            identidad = actual.codigo if actual else codigo or _clave(nombre)
            if identidad in vistos or _clave(nombre) in vistos:
                raise ValidationError(f"{nombre} está repetido en la planilla.")

            categoria = datos.pop("categoria", "")
            campos = {c: v for c, v in datos.items() if v}
            for campo, etiqueta in (("stock_actual", "Stock"), ("stock_minimo", "Stock mínimo"), ("stock_maximo", "Stock máximo"), ("precio_unitario", "Precio"), ("vida_util_dias", "Vida útil")):
                if campo in campos:
                    campos[campo] = _entero(campos[campo], etiqueta)
            if "vida_util_dias" in campos:
                campos["vida_util_dias"] = int(campos["vida_util_dias"]) or None
            minimo = campos.get("stock_minimo", actual.stock_minimo if actual else 0)
            maximo = campos.get("stock_maximo", actual.stock_maximo if actual else 0)
            if maximo and minimo > maximo:
                raise ValidationError("El stock mínimo no puede ser mayor que el máximo.")
            if categoria:
                categoria = categoria.replace(",", " ")
                campos["descripcion"] = f"{nombre} — {categoria}, uso operacional en faena."
            campos["nombre"] = nombre
            stock = campos.pop("stock_actual", None)
            ImportacionService._largos(Inventario, campos)
            vistos.update({identidad, _clave(nombre)})

            if actual is not None:
                def actualizar():
                    for campo, valor in campos.items():
                        setattr(actual, campo, valor)
                    actual.save(update_fields=list(campos))
                # Pisar el stock borraría entregas ya hechas: para eso están
                # Recibir mercadería y los conteos, que dejan registro.
                cambia = stock is not None and stock != actual.stock_actual
                return "actualiza", actualizar, f"El stock sigue en {int(actual.stock_actual)}: se corrige con un conteo." if cambia else ""

            codigo = codigo or codigo_libre()
            usados.add(codigo)

            def crear():
                inicial = stock or 0
                producto = Inventario.objects.create(bodega=bodega, codigo=codigo, stock_actual=inicial, **campos)
                if inicial:
                    MovimientoInventario.objects.create(
                        usuario=usuario, bodega=bodega, inventario=producto, tipo_movimiento="INGRESO",
                        cantidad=inicial, stock_anterior=0, stock_actual=inicial, observacion="Stock inicial (carga desde Excel)",
                    )
            return "nuevo", crear, ""

        return preparar
