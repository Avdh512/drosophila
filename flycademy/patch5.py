p = 'src/brain.js'
s = open(p, encoding='utf-8').read()
s = s.replace('ri[N_SENS + k] = r * 0.0;', 'ri[N_SENS + k] = r * 0.25;')
open(p, 'w', encoding='utf-8').write(s)

p = 'index.html'
s = open(p, encoding='utf-8').read()
s = s.replace('spiking brain \u00b7 48 neurons', 'spiking brain \u00b7 720 real neurons')
s = s.replace('spiking brain \u00b7 56 neurons', 'spiking brain \u00b7 720 real neurons')
open(p, 'w', encoding='utf-8').write(s)
print('ok')
