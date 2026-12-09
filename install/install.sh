#!/usr/bin/env bash
# Instalador idempotente: deja la config de Claude Code del host apuntando a la copia instalada de este plugin —
# statusLine y hook Stop del TTL. Vuelve a ejecutarlo tras cada actualización del plugin y no
# duplica nada: sustituye sus propias entradas y no toca las de terceros.
#
#   bash install/install.sh [--settings <ruta>]   (por defecto ~/.claude/settings.json)
#
# URLs por host como variables del entorno del instalador (se hornean en los comandos escritos):
#   NEXUS_URL=https://...     el panel de enrutado que lee el hook Stop del TTL; sin él no hay hook ni segmento TTL.
set -euo pipefail

dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
settings=~/.claude/settings.json
while [ $# -gt 0 ]; do
  case "$1" in
    --settings) settings="$2"; shift 2 ;;
    *) echo "uso: install.sh [--settings <ruta>]" >&2; exit 2 ;;
  esac
done
command -v jq >/dev/null || { echo "install: hace falta jq" >&2; exit 1; }

sl_cmd="bash '$dir/statusline/claude-statusline-panel'"
tt_cmd=""; [ -n "${NEXUS_URL:-}" ] && tt_cmd="NEXUS_URL='$NEXUS_URL' node '$dir/console/ttl-stop.ts' 2>/dev/null || true"

mkdir -p "$(dirname "$settings")"
[ -f "$settings" ] || printf '{}\n' > "$settings"

# statusLine + hook Stop por jq, escritura atómica. Las entradas propias se reconocen por la ruta del plugin y se
# reescriben enteras; cualquier otra entrada ajena (otros hooks, otros matchers) sale intacta. `sugiere-stop.ts` es de
# versiones anteriores (se retiró la sugerencia de reserva): se quita y no se vuelve a poner.
tmp=$(mktemp); trap 'rm -f "$tmp"' EXIT
jq --arg sl "$sl_cmd" --arg tt "$tt_cmd" '
  .statusLine = {type: "command", command: $sl}
  | .hooks //= {}
  | .hooks.Stop = ((.hooks.Stop // [])
      | map(.hooks |= map(select(((.command // "") | test("(sugiere|ttl)-stop\\.ts")) | not)))
      | map(select((.hooks // []) | length > 0)))
  | if $tt == "" then . else .hooks.Stop += [{matcher: "", hooks: [{type: "command", command: $tt, timeout: 10}]}] end
' "$settings" > "$tmp" && mv "$tmp" "$settings" && trap - EXIT

# El /sugiere que instalaban versiones anteriores: fuera, solo si es el nuestro.
grep -qs 'sugiere-stop\.ts' ~/.claude/commands/sugiere.md && rm -f ~/.claude/commands/sugiere.md

# Un vigía que ya corría sigue con el código de antes: se para y la barra arranca el nuevo en el siguiente repintado.
# Anclado al comando del vigía: una shell cuya línea nombre la misma ruta no es él.
pkill -f "^[^ ]*[Pp]ython[0-9.]* $dir/console/vigia.py" 2>/dev/null || true

echo "instalado en $settings"
echo "  statusLine: $sl_cmd"
if [ -n "$tt_cmd" ]; then echo "  Stop (TTL): $tt_cmd"; fi
