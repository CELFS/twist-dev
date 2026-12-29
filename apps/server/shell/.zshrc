# Loaded only by the embedded interactive shell. Leave child shells and user files alone.
unsetopt RCS
typeset -gr _twist_marker="$TWIST_PTY_MARKER"
unset ZDOTDIR TWIST_PTY_MARKER
PROMPT='%F{#55C7DC}● %m %F{#6DE3C3}%1~ %F{#91EFA9}%#%f '

# Keep directory reports separate from ZLE, including when cd redirects its output.
typeset -g _twist_pwd=$PWD
_twist_directory() {
  (( ZSH_SUBSHELL )) && return 0
  [[ $PWD == "$_twist_pwd" ]] && return 0
  local dir=${PWD:A}
  # Never pass terminal control characters through an OSC payload.
  [[ $dir == *[[:cntrl:]]* ]] && dir=''
  print -rn -- $'\e]6971;'"${_twist_marker}:cwd:$dir"$'\a' > /dev/tty && typeset -g _twist_pwd=$PWD
}
autoload -Uz add-zsh-hook
add-zsh-hook chpwd _twist_directory
add-zsh-hook precmd _twist_directory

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
