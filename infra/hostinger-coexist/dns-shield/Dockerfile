# ==============================================================================
# NewLauncher v5.0.0 — Escudo DNS Anti-Malware Isolado (Hostinger KVM4 Coexist)
#
# - Imagem ultra-leve (~12 MB) baseada em alpine:3.21 + dnsmasq + bind-tools.
# - Executa sem privilégios como usuário `dnsmasq` na porta 5353 (NUNCA porta 53).
# - Zero escrita em disco em runtime (100% compatível com `read_only: true`).
# ==============================================================================
FROM alpine:3.21

RUN apk add --no-cache dnsmasq bind-tools \
    && mkdir -p /etc/dnsmasq.d \
    && chmod 0755 /etc/dnsmasq.d

COPY dnsmasq.conf /etc/dnsmasq.conf
COPY blocklist-tvbox.conf /etc/dnsmasq.d/blocklist-tvbox.conf

RUN chmod 0644 /etc/dnsmasq.conf /etc/dnsmasq.d/blocklist-tvbox.conf \
    && dnsmasq --test --conf-file=/etc/dnsmasq.conf

USER dnsmasq

EXPOSE 5353/udp 5353/tcp

CMD ["dnsmasq", "--keep-in-foreground", "--conf-file=/etc/dnsmasq.conf"]
