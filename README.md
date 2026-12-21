# Rua dos Campeoes

## Executar localmente

```bash
npm start
```

Abra `http://localhost:4180`.

No menu, escolha entre quatro mapas e personalize uniforme, rosto, tom de pele,
penteado e cor do cabelo. As escolhas ficam salvas neste dispositivo.

O modo 2v2 precisa de um servidor Node.js hospedado publicamente; o link do
GitHub Pages disponibiliza 1v1 e sobrevivência.

Ao perder toda a energia, o lutador recebe a animação ragdoll, caindo ao
chão com braços e pernas soltas.

## Publicar no Vercel

1. Instale o CLI: `npm i -g vercel`
2. Entre na pasta: `cd /root/.copilot/session-state/cace10108386404d891faa0d2c1757bd/files`
3. Execute: `vercel login`
4. Execute: `vercel --prod`

O Vercel mostrará o endereço público do jogo. Use o modo 1v1 ou sobrevivência imediatamente.

O 2v2 online precisa de Redis ou outro banco compartilhado. Em modo serverless, a memória de cada instância não é compartilhada.
