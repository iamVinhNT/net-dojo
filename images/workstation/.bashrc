# Net Dojo workstation bash configuration

# Load bash completion
if [ -f /usr/share/bash-completion/bash_completion ]; then
  . /usr/share/bash-completion/bash_completion
elif [ -f /etc/bash_completion ]; then
  . /etc/bash_completion
fi

# Shell defaults
alias k='kubectl'
export EDITOR="vim"
export SCRATCH_DIR="${SCRATCH_DIR:-/home/dojo/work}"

# Autocompletion
if command -v kubectl >/dev/null 2>&1; then
  source <(kubectl completion bash)
  complete -o default -F __start_kubectl k
fi

# Prompt showing current context and namespace cached by kubeconfig modification time
__kube_ps1() {
  local cfg="${KUBECONFIG:-$HOME/.kube/config}"
  if [ -f "$cfg" ]; then
    local mtime
    mtime=$(stat -c %Y "$cfg" 2>/dev/null)
    if [ "$mtime" != "$__cached_kube_mtime" ]; then
      __cached_kube_mtime="$mtime"
      local ctx_ns
      ctx_ns=$(kubectl config view --minify -o jsonpath='{.current-context}{"\t"}{..namespace}' 2>/dev/null)
      local ctx="${ctx_ns%%$'\t'*}"
      local ns="${ctx_ns#*$'\t'}"
      [ -z "$ctx" ] && ctx="none"
      [ -z "$ns" ] && ns="default"
      __cached_kube_str="[${ctx}:${ns}]"
    fi
  else
    __cached_kube_str="[none:default]"
  fi
  local user_disp
  user_disp="$(id -un 2>/dev/null || id -u 2>/dev/null || echo 'dojo')"
  PS1="${__cached_kube_str} ${user_disp}@net-dojo:\w\$ "
}

PROMPT_COMMAND=__kube_ps1

# Login welcome message
if [[ $- == *i* ]] && [ -z "$BASH_EXECUTION_STRING" ]; then
  echo "=========================================================="
  echo "                 Welcome to Net Dojo                      "
  echo "=========================================================="
  echo "Context:   $(kubectl config current-context 2>/dev/null || echo 'none')"
  echo "Client:    $(kubectl version --client 2>/dev/null | head -n 1)"
  echo "Aliases:   k='kubectl'"
  echo "Scratch:   /home/dojo/work"
  echo "=========================================================="
fi
