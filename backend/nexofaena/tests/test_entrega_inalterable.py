from decimal import Decimal

from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from nexofaena.models.entrega import EntregaEPP
from nexofaena.tests.base import crear_bodega, crear_producto, crear_trabajador, crear_usuario


@override_settings(TELEGRAM_NOTIFICACIONES_ACTIVAS=False)
class EntregaInalterableTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.client.force_authenticate(crear_usuario(username="admin_comp", rol_nombre="Administrador"))
        bodega = crear_bodega()
        self.producto = crear_producto(bodega, stock=Decimal("10"))
        self.respuesta = self.client.post("/api/entregas-epp/", {
            "trabajador": crear_trabajador(cargo="Soldador").id, "bodega": bodega.id,
            "firma_base64": "data:image/png;base64,AAAA",
            "detalles": [{"inventario": self.producto.id, "cantidad": 2}],
        }, format="json")

    def test_al_crear_devuelve_todo_lo_que_necesita_el_comprobante(self):
        self.assertEqual(self.respuesta.status_code, 201)
        datos = self.respuesta.data["data"]
        self.assertEqual(datos["trabajador_cargo"], "Soldador")
        self.assertEqual(datos["firma_base64"], "data:image/png;base64,AAAA")
        self.assertEqual(datos["detalles"][0]["producto_nombre"], self.producto.nombre)

    def test_ni_un_administrador_puede_editarla_o_borrarla(self):
        ruta = f"/api/entregas-epp/{self.respuesta.data['data']['id']}/"
        self.assertEqual(self.client.delete(ruta).status_code, 405)
        self.assertEqual(self.client.put(ruta, {}, format="json").status_code, 405)
        self.assertEqual(self.client.patch(ruta, {"firma_base64": ""}, format="json").status_code, 405)
        self.assertEqual(EntregaEPP.objects.get().firma_base64, "data:image/png;base64,AAAA")
