from rest_framework import serializers

from nexofaena.models.certificacion import CertificacionTrabajador


class CertificacionTrabajadorSerializer(serializers.ModelSerializer):
    trabajador_nombre = serializers.SerializerMethodField()
    trabajador_cargo = serializers.CharField(source="trabajador.cargo", read_only=True)
    estado = serializers.CharField(read_only=True)
    dias_para_vencer = serializers.IntegerField(read_only=True)

    class Meta:
        model = CertificacionTrabajador
        fields = [
            "id", "trabajador", "trabajador_nombre", "trabajador_cargo", "nombre", "entidad_emisora",
            "codigo", "fecha_emision", "fecha_vencimiento", "observacion", "estado", "dias_para_vencer",
        ]

    def get_trabajador_nombre(self, obj) -> str:
        t = obj.trabajador
        return f"{t.nombres} {t.apellido_paterno}".strip()

    def validate_nombre(self, valor):
        valor = " ".join(valor.split())
        if not valor:
            raise serializers.ValidationError("Indica qué certificación es.")
        return valor

    def validate(self, datos):
        emision = datos.get("fecha_emision", getattr(self.instance, "fecha_emision", None))
        vencimiento = datos.get("fecha_vencimiento", getattr(self.instance, "fecha_vencimiento", None))
        if emision and vencimiento and vencimiento <= emision:
            raise serializers.ValidationError({"fecha_vencimiento": "Debe ser posterior a la fecha de emisión."})
        return datos
