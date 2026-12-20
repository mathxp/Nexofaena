import re


def normalizar_rut(rut):
    """"12.345.678-k" -> "12345678-K" (el formato en que se guarda)."""
    limpio = re.sub(r"[^0-9kK]", "", str(rut or "")).upper()
    return f"{limpio[:-1]}-{limpio[-1]}" if len(limpio) >= 2 else limpio


def rut_valido(rut):
    """Comprueba el dígito verificador (módulo 11)."""
    encontrado = re.fullmatch(r"(\d{6,8})-([0-9K])", normalizar_rut(rut))
    if not encontrado:
        return False
    cuerpo, dv = encontrado.groups()
    suma = sum(int(d) * (2 + i % 6) for i, d in enumerate(reversed(cuerpo)))
    esperado = 11 - suma % 11
    return dv == {11: "0", 10: "K"}.get(esperado, str(esperado))
