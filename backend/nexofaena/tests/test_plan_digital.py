"""Plan Digital: con PLAN_FACIAL apagado no queda rastro del facial en la API."""
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from nexofaena.models.alerta import Alerta, TipoAlerta
from nexofaena.services.dashboard_service import DashboardService
from nexofaena.tests.base import crear_trabajador, crear_usuario


@override_settings(TELEGRAM_NOTIFICACIONES_ACTIVAS=False, PLAN_FACIAL=False)
class PlanDigitalTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.client.force_authenticate(crear_usuario(username="admin_digital", rol_nombre="Administrador"))
        self.trabajador = crear_trabajador(face_descriptor=[0.1] * 128)

    def test_la_ficha_no_entrega_el_rostro(self):
        datos = self.client.get(f"/api/trabajadores/{self.trabajador.id}/").data
        self.assertNotIn("face_descriptor", datos)
        self.assertNotIn("face_enrolado_en", datos)

    def test_los_endpoints_faciales_no_existen(self):
        for accion in ("enrolar-rostro", "reiniciar-rostro", "reportar-suplantacion"):
            respuesta = self.client.post(f"/api/trabajadores/{self.trabajador.id}/{accion}/", {}, format="json")
            self.assertEqual(respuesta.status_code, 404, accion)
        self.trabajador.refresh_from_db()
        self.assertIsNotNone(self.trabajador.face_descriptor, "ocultar no borra lo guardado")

    def test_las_alertas_faciales_antiguas_no_se_muestran(self):
        Alerta.objects.create(tipo_alerta=TipoAlerta.INTENTO_SUPLANTACION, mensaje="rostro")
        Alerta.objects.create(tipo_alerta=TipoAlerta.SISTEMA, mensaje="normal")

        self.assertEqual([a["mensaje"] for a in self.client.get("/api/alertas/").data], ["normal"])
        self.assertEqual(DashboardService.obtener_operativo()["alertas_abiertas"], 1)
        with override_settings(PLAN_FACIAL=True):
            self.assertEqual(len(self.client.get("/api/alertas/").data), 2)
