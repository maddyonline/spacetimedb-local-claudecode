set shell := ["bash", "-cu"]

default:
  @just --list

up:
  @./scripts/dev-up.sh

down:
  @./scripts/dev-down.sh

