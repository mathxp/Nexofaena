import csv
import re
import tempfile
from datetime import datetime
from io import StringIO
from pathlib import Path
from unittest.mock import patch
from zoneinfo import ZoneInfo

from django.core.management import call_command
from django.test import TestCase, override_settings

from nexofaena.models.entrega import DetalleEntregaEPP
from nexofaena.models.inventario import Inventario
from nexofaena.models.movimiento_inventario import MovimientoInventario
from nexofaena.models.trabajador import Trabajador

AHORA = datetime(2026, 10, 15, 13, 0, tzinfo=ZoneInfo("America/Santiago"))
ARCHIVOS = ["bodegas", "productos", "trabajadores", "entregas_detalle", "movimientos", "alertas", "conteos_ciclicos"]


def leer(carpeta, nombre):
    with open(Path(carpeta) / f"{nombre}.csv", encoding="utf-8-sig", newline="") as archivo:
        return list(csv.DictReader(archivo, delimiter=";"))


@override_settings(TELEGRAM_NOTIFICACIONES_ACTIVAS=False)
class ExportarDatasetTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        with patch("django.utils.timezone.now", return_value=AHORA):
            call_command("seed_rentamaq", stdout=StringIO())

    def setUp(self):
        self.temporal = tempfile.TemporaryDirectory()
        self.carpeta = self.temporal.name
        call_command("exportar_dataset", "--salida", self.carpeta, stdout=StringIO())

    def tearDown(self):
        self.temporal.cleanup()

    def test_crea_todas_las_tablas_y_el_diccionario(self):
        for nombre in ARCHIVOS:
            self.assertTrue((Path(self.carpeta) / f"{nombre}.csv").exists(), nombre)
        self.assertIn("Modelo sugerido para Power BI", (Path(self.carpeta) / "LEEME.md").read_text(encoding="utf-8"))

    def test_cantidades_cuadran_con_la_base(self):
        self.assertEqual(len(leer(self.carpeta, "entregas_detalle")), DetalleEntregaEPP.objects.count())
        self.assertEqual(len(leer(self.carpeta, "movimientos")), MovimientoInventario.objects.count())
        self.assertEqual(len(leer(self.carpeta, "productos")), Inventario.objects.count())
        self.assertEqual(len(leer(self.carpeta, "trabajadores")), Trabajador.objects.count())

    def test_no_sale_ningun_dato_personal(self):
        contenido = "".join((Path(self.carpeta) / f"{n}.csv").read_text(encoding="utf-8-sig") for n in ARCHIVOS)
        for t in Trabajador.objects.all():
            self.assertNotIn(t.rut, contenido)
            self.assertNotIn(f"{t.nombres} {t.apellido_paterno}", contenido)
        self.assertIsNone(re.search(r"\b\d{1,2}\.?\d{3}\.?\d{3}-[\dkK]\b", contenido), "no debe haber RUT")

    def test_relaciones_validas_para_power_bi(self):
        productos = {f["producto_id"] for f in leer(self.carpeta, "productos")}
        trabajadores = {f["trabajador_id"] for f in leer(self.carpeta, "trabajadores")}
        bodegas = {f["bodega_id"] for f in leer(self.carpeta, "bodegas")}

        for fila in leer(self.carpeta, "entregas_detalle"):
            self.assertIn(fila["producto_id"], productos)
            self.assertIn(fila["trabajador_id"], trabajadores)
            self.assertIn(fila["bodega_id"], bodegas)
            self.assertRegex(fila["fecha"], r"^\d{4}-\d{2}-\d{2}$")
            self.assertRegex(fila["cantidad"], r"^\d+$", "cantidades enteras")
        self.assertTrue(all(t.startswith("T-") for t in trabajadores))

    def test_categorias_detectadas(self):
        categorias = {f["categoria"] for f in leer(self.carpeta, "productos")}
        self.assertIn("EPP", categorias)
        self.assertNotIn("Sin categoría", categorias)
