# Loaded only by the embedded interactive shell. Leave child shells and user files alone.
unsetopt RCS
typeset -gr _twist_marker="$TWIST_PTY_MARKER"
unset ZDOTDIR TWIST_PTY_MARKER

# Expand zsh's own prompt escapes first so the gradient follows the displayed directory.
typeset -g _twist_default_prompt=$PROMPT
_twist_prompt() {
  [[ $PROMPT == "$_twist_default_prompt" ]] || return 0
  local text='•%m %1~ %#' color result=$'%{\e]6971;'"$_twist_marker"$':prompt\a%}'
  text=${(%)text}
  local -i i last=$(( ${#text} - 1 ))
  for (( i = 0; i <= last; i++ )); do
    printf -v color '%%F{#%02x%02x%02x}' \
      $(( 0x55 + (0x91 - 0x55) * i / last )) \
      $(( 0xc7 + (0xef - 0xc7) * i / last )) \
      $(( 0xdc - (0xdc - 0xa9) * i / last ))
    result+="$color${text[i+1]//\%/%%}"
  done
  [[ -o promptbang ]] && result=${result//!/!!}
  _twist_default_prompt="$result%f "
  if [[ -o promptsubst ]]; then
    # Keep directory text out of shell substitution when the user enables it.
    typeset -g _twist_prompt_text=$_twist_default_prompt
    _twist_default_prompt='${_twist_prompt_text}'
  fi
  PROMPT=$_twist_default_prompt
}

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
add-zsh-hook precmd _twist_prompt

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
