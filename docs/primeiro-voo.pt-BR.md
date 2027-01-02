# Primeiro voo

> 🇺🇸 [English version](first-flight.md)

Ninguém voou esta versão ainda. O roteiro vai do que não machuca ao que machuca, e cada passo
precisa funcionar antes do próximo. Pare na primeira surpresa.

**A saída, sempre:** segure o botão de ação por um segundo. Os motores param e o drone cai. De
80 cm isso custa uma hélice, mais barato que qualquer outra coisa.

## 1. Na mesa, sem as hélices

- [ ] `mpremote run drone/drone_monitor.py`. A bateria cheia marca perto de 4,2 V. Levante o
      drone um braço: a altura sobe mais ou menos isso.
- [ ] `mpremote run controller/imu_monitor.py`. Mão para frente dá pitch positivo, para a direita
      dá roll positivo, no sentido horário dá yaw positivo. Se não der, corrija `MOUNT`.
- [ ] O [teste de bancada](README.pt-BR.md#-teste_de_bancada) inteiro.
- [ ] Desligue a luva com os motores girando. Depois de um segundo o drone começa a pousar: eles
      desaceleram e param. Continuam a toda depois de cinco segundos? Não siga adiante.
- [ ] Vai pilotar com o celular? Com os motores girando, bloqueie a tela. Tem que acontecer o
      mesmo.

## 2. O lugar

- [ ] Três por três metros livres, dentro de casa, sem ventilador, ar-condicionado nem janela
      aberta. O drone mantém a altura com um barômetro, e ar em movimento o engana.
- [ ] Ele mantém altura, **não posição**. Vai escorregar para os lados, e quem traz de volta é
      você.
- [ ] Ninguém ao alcance, cabelo preso, olhos protegidos. Bateria carregada.

## 3. Trinta segundos de nada

- [ ] Coloque as hélices: cada uma no seu lugar, pelas marcas do manual da 01Studio.
- [ ] Decole, mantenha a mão nivelada, corrija só o que escorregar. Meio minuto. Pouse.
- [ ] Espere cinco segundos antes de desligar a luva: é quando ela salva o voo.
- [ ] `python flight_report.py --fetch`

| O relatório diz | Faça isto |
| :--- | :--- |
| `height` com `!!` | Procure ar em movimento primeiro. Depois cubra o barômetro do drone com um pedaço de espuma aberta: ela segura vento e luz |
| `link` com `!!` | Use o `DRONE_MAC` real em vez de broadcast e tente outro `WIFI_CHANNEL` nas duas placas |
| `timing` com `!!` | Encurte os fios do GY-91; erro de leitura custa tempo |
| `battery` com `!!` no primeiro minuto | Bateria velha ou mal carregada |
| `roll` ou `pitch` "against the stick" | É só o sinal da leitura do drone, a não ser que ele também tenha ido para o lado errado: aí corrija `MOUNT` |

Compare a altura do relatório com o que você viu. Se ele diz 80 cm e o drone passeava entre 50 cm
e 1,10 m, acredite nos seus olhos.

## 4. Uma direção de cada vez

- [ ] Frente, trás, direita, esquerda, um pouco de cada, voltando ao nível. Ele vai para onde a
      mão aponta, visto de trás do drone.
- [ ] Punho no sentido horário: o nariz gira no sentido horário. Dali em diante, para frente é
      para onde o nariz aponta.
- [ ] Para frente e um pouco para a direita ao mesmo tempo: curva para a direita. Depois para a
      esquerda. Até aqui isso só voou no simulador, então comece com pouca inclinação e bastante
      espaço. Se virar demais ou para o lado errado, use `LEAN_TURN = 0` em
      `drone/drone_config.py` e grave o drone de novo.
- [ ] Botões de subir e descer.

Nervoso demais? Suba `TILT_FULL_SCALE_DEG` para 45 ou 60.

## 5. A bateria

- [ ] Paire baixo até a luva avisar, e depois até o drone pousar sozinho. Marque o tempo.
- [ ] O relatório mostra quanto a tensão cai. Em `drone/drone_config.py`, `BATTERY_LAND_V` é o
      nível que o manual da 01Studio chama de baixo, e `BATTERY_WARN_V` é um palpite um pouco
      acima dele. Se ele pousar com muita carga sobrando, baixe 0,05 V por vez, nunca abaixo de
      3,0 V.

## 6. O freio de obstáculo, se tiver

- [ ] Na mão, com `drone_monitor.py`: aproxime uma parede. A distância acompanha e o comando para
      frente cai a 0% perto de 80 cm. Aponte para o chão da altura de voo: ele não pode
      confundir o chão com um obstáculo.
- [ ] No ar, devagar, contra algo macio, como um lençol pendurado. Depois um pouco mais rápido.
- [ ] Se parar tarde, aumente `BRAKE_STOP_CM`. Se ficar balançando para frente e para trás,
      diminua `BRAKE_LEAN_BACK`. Se ficar lento demais em espaço aberto, diminua um pouco
      `BRAKE_COAST_S`.

Ele não vê os lados, atrás, nem vidro. Ajuda um piloto atento e não substitui nenhum.
