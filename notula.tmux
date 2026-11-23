#!/usr/bin/env bash
# Source from tmux.conf:  run-shell /path/to/notula/notula.tmux
# Keys (prefix + key):  set -g @notula_key g        search / new note
#                       set -g @notula_image_key i  insert an image
# Image sources:        set -g @notula_image_dirs "~/Downloads ~/Desktop ~/Pictures"
# The image picker is a zoomed pane, not a popup: image passthrough only
# works from panes. (tmux doesn't expand formats in a popup's command; the scripts ask tmux for
# the current window themselves.)
root=$(cd "$(dirname "$0")" && pwd)
key=$(tmux show-options -gqv @notula_key); key=${key:-g}
image_key=$(tmux show-options -gqv @notula_image_key); image_key=${image_key:-i}
not_notes="display-message 'notula: not a notes window'"

tmux bind-key "$key" if-shell -F '#{@notula_dir}' \
  "display-popup -E -w 80% -h 70% -d '#{@notula_dir}' '$root/libexec/notula-search'" \
  "$not_notes"
tmux bind-key "$image_key" if-shell -F '#{@notula_dir}' \
  "split-window -Z -c '#{@notula_dir}' '$root/libexec/notula-image'" \
  "$not_notes"
