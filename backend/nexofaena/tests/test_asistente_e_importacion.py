from datetime import date
from decimal import Decimal

from django.core.cache import cache
from django.test import SimpleTestCase, TestCase, override_settings
from rest_framework.test import APIClient

from nexofaena.models.inventario import Inventario
from nexofaena.models.movimiento_inventario import MovimientoInventario
from nexofaena.models.trabajador import Trabajador
from nexofaena.services.rut import normalizar_rut, rut_valido
from nexofaena.tests.base import crear_bodega, crear_producto, crear_trabajador, crear_unidad_activo, crear_usuario


class RutTests(SimpleTestCase):
    def test_digito_verificador(self):
        self.assertEqual(normalizar_rut("12.345.678-5"), "12345678-5")
        for bueno in ("12.345.678-5", "111111111", "18000002-k"):
            self.assertTrue(rut_valido(bueno), bueno)
        for malo in ("12.345.678-9", "", "abc", "1-9"):
            self.assertFalse(rut_valido(malo), malo)


@override_settings(TELEGRAM_NOTIFICACIONES_ACTIVAS=False)
class ImportacionTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.client.force_authenticate(crear_usuario(username="admin_xls", rol_nombre="Administrador"))
        self.bodega = crear_bodega("Bodega Central")

    def importar(self, tipo, filas, confirmar=True):
        return self.client.post(f"/api/importar/{tipo}/", {"filas": filas, "bodega": self.bodega.id, "confirmar": confirmar}, format="json")

    def test_revisar_no_guarda_nada(self):
        datos = self.importar("trabajadores", [{"RUT": "12.345.678-5", "Nombres": "Ana", "Apellido paterno": "Rojas", "Cargo": "Rigger"}], confirmar=False).data
        self.assertEqual((datos["nuevos"], datos["guardado"]), (1, False))
        self.assertFalse(Trabajador.objects.exists())

    def test_trabajadores_nuevos_existentes_y_con_error(self):
        crear_trabajador(rut="11111111-1", cargo="Ayudante", talla_ropa="M")
        datos = self.importar("trabajadores", [
            {"Rut": "12.345.678-5", "Nombre": "Ana", "Apellido": "Rojas", "Cargo": "Rigger", "Turno": "Día", "Fecha de ingreso": "05-03-2024", "Calzado": 38},
            {"Rut": "11.111.111-1", "Nombre": "Juan", "Apellido": "Pérez", "Cargo": "Soldador", "Calzado": ""},
            {"Rut": "12.345.678-9", "Nombre": "Malo", "Apellido": "Dígito", "Cargo": "X"},
            {"Rut": "12345678-5", "Nombre": "Ana", "Apellido": "Repetida", "Cargo": "X"},
            {"Rut": "", "Nombre": "Sin", "Apellido": "Rut", "Cargo": "X"},
            {"Rut": "", "Nombre": "", "Apellido": "", "Cargo": ""},
        ]).data
        self.assertEqual((datos["nuevos"], datos["actualizados"], datos["errores"]), (1, 1, 3), datos)
        self.assertEqual([f["fila"] for f in datos["filas"] if f["accion"] == "error"], [4, 5, 6])
        ana = Trabajador.objects.get(rut="12345678-5")
        self.assertEqual((ana.turno, ana.fecha_ingreso, ana.talla_calzado), ("dia", date(2024, 3, 5), "38"))
        juan = Trabajador.objects.get(rut="11111111-1")
        self.assertEqual((juan.cargo, juan.talla_ropa), ("Soldador", "M"), "una celda vacía no borra lo que había")

    def test_productos_nuevos_con_stock_registrado_y_existentes_sin_pisarlo(self):
        casco = crear_producto(self.bodega, codigo="C-1", stock=Decimal("7"), marca="MSA")
        datos = self.importar("productos", [
            {"Código": "g-9", "Producto": "Guantes", "Categoría": "EPP", "Stock": "1.200", "Mínimo": 5, "Precio": "$ 3.990"},
            {"Código": "C-1", "Producto": "Casco de seguridad", "Stock": 50, "Precio": 20000},
            {"Código": "", "Producto": "Cinta", "Stock": ""},
            {"Código": "X-1", "Producto": "Malo", "Stock": "3,5"},
        ]).data
        self.assertEqual((datos["nuevos"], datos["actualizados"], datos["errores"]), (2, 1, 1), datos)
        guantes = Inventario.objects.get(codigo="G-9")
        self.assertEqual((guantes.stock_actual, guantes.precio_unitario, guantes.categoria), (1200, 3990, "EPP"))
        self.assertEqual(MovimientoInventario.objects.get().cantidad, 1200)
        casco.refresh_from_db()
        self.assertEqual((casco.stock_actual, casco.precio_unitario, casco.marca), (7, 20000, "MSA"))
        self.assertTrue(Inventario.objects.get(nombre="Cinta").codigo.startswith("P-"))

    def test_un_codigo_de_otra_bodega_no_se_mueve(self):
        crear_producto(crear_bodega("Otra"), codigo="C-1")
        self.assertEqual(self.importar("productos", [{"Código": "C-1", "Nombre": "Casco"}]).data["errores"], 1)

    def test_falta_una_columna_o_permiso(self):
        self.assertIn("rut", self.importar("trabajadores", [{"Nombres": "Ana"}]).data["detail"])
        self.client.force_authenticate(crear_usuario(username="bode_xls"))
        self.assertEqual(self.importar("trabajadores", [{"RUT": "1"}]).status_code, 403)


@override_settings(TELEGRAM_NOTIFICACIONES_ACTIVAS=False, DASHBOARD_RECALCULO_EN_SEGUNDO_PLANO=False)
class AsistenteTests(TestCase):
    def setUp(self):
        cache.clear()
        self.client = APIClient()
        self.client.force_authenticate(crear_usuario(username="bode_bot"))
        bodega = crear_bodega("Bodega Central")
        self.casco = crear_producto(bodega, stock=Decimal("12"))
        radio = crear_producto(bodega, nombre="Radio portátil", stock=Decimal("2"), es_devolutivo=True)
        unidad = crear_unidad_activo(radio, "RADIO-007")
        crear_unidad_activo(radio, "RADIO-008")
        rosa = crear_trabajador(nombres="Rosa", apellido_paterno="Vega")
        for detalle in ({"inventario": self.casco.id, "cantidad": 1}, {"inventario": radio.id, "cantidad": 1, "unidad_activo": unidad.id}):
            self.client.post("/api/entregas-epp/", {"trabajador": rosa.id, "bodega": bodega.id, "detalles": [detalle]}, format="json")

    def preguntar(self, texto):
        datos = self.client.post("/api/asistente/", {"pregunta": texto}, format="json").data
        return datos["texto"] + " " + " ".join(f"{i['titulo']} {i['detalle']}" for i in datos["items"])

    def test_responde_con_los_datos_del_sistema(self):
        casos = {
            "¿Cuántos cascos quedan?": "Casco de seguridad: 11",
            "stock de casco": "Casco de seguridad: 11",
            "¿Quién tiene radios?": "RADIO-007 · Rosa Vega",
            "quien tiene la radio 7": "lo tiene Rosa Vega",
            "dónde está la radio 8": "RADIO-008 está en bodega. Todavía no se ha prestado.",
            "¿Qué tiene Rosa Vega?": "Tiene Radio portátil RADIO-007",
            "¿quién retiró cascos hoy?": "Rosa Vega · 1 × Casco de seguridad",
            "¿Cuántas entregas hubo hoy?": "Hubo 2 entrega(s) hoy",
            "¿Qué está atrasado?": "Nada atrasado",
            "qué hay que comprar": "no hay que comprar nada",
            "lo más retirado": "Casco de seguridad 1 unidades",
            "¿hay alertas?": "alerta",
        }
        for pregunta, esperado in casos.items():
            self.assertIn(esperado, self.preguntar(pregunta), pregunta)

    def test_si_no_entiende_lo_dice_y_no_inventa(self):
        datos = self.client.post("/api/asistente/", {"pregunta": "cuál es la capital de Francia"}, format="json").data
        self.assertIn("No entendí", datos["texto"])
        self.assertTrue(datos["sugerencias"])
        self.assertEqual(self.client.post("/api/asistente/", {}, format="json").status_code, 200)

    def test_analisis_de_inicio_sin_dinero_y_reporte_sin_firmas(self):
        self.assertNotIn("clp", str(self.client.get("/api/inicio/analisis/").data).lower())
        fila = self.client.get("/api/entregas-epp/?sin_firma=1&desde=2020-01-01").data[0]
        self.assertNotIn("firma_base64", fila)
        self.assertIs(fila["firmada"], False)
        self.assertEqual(self.client.get("/api/entregas-epp/?hasta=2020-01-01").data, [])
