# Loaded only by the embedded interactive shell. Leave child shells and user files alone.
unsetopt RCS
typeset -gr _twist_marker="$TWIST_PTY_MARKER"
unset ZDOTDIR TWIST_PTY_MARKER
PROMPT='%m %1~ %# '

# Report editor state only. Never include the command line in the control sequence.
_twist_edit_state() {
  local state=busy
  if [[ $CONTEXT == start && -z $BUFFER ]] && (( !PENDING && !KEYS_QUEUED_COUNT )); then
    state=idle
  elif [[ $CONTEXT == start ]]; then
    state=pending
  fi
  [[ $state == pending && $_twist_last == pending ]] && return 0
  typeset -g _twist_last=$state
  print -rn -- $'\e]6971;'"${_twist_marker}:$state"$'\a'
}
_twist_finish() {
  typeset -g _twist_last=busy
  print -rn -- $'\e]6971;'"${_twist_marker}:busy"$'\a'
}
zmodload zsh/zle
autoload -Uz add-zle-hook-widget
add-zle-hook-widget line-init _twist_edit_state
add-zle-hook-widget line-pre-redraw _twist_edit_state
add-zle-hook-widget line-finish _twist_finish
