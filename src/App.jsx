import { useState, useEffect } from 'react'
import { Wifi, WifiOff, ShieldCheck, Wrench, Lock, RefreshCw, LogOut } from 'lucide-react'
import { dbLocal, sincronizarCatalogosLocales, procesarColasPendientes } from './lib/dbOffline'
import { supabase } from './lib/supabase'
import VistaMecanico from './components/VistaMecanico'
import VistaSupervisor from './components/VistaSupervisor'

export default function App() {
  const [enLinea, setEnLinea] = useState(navigator.onLine)
  const [sincronizando, setSincronizando] = useState(false)
  const [usuarios, setUsuarios] = useState([])
  const [usuarioSeleccionado, setUsuarioSeleccionado] = useState(null)
  const [pinIngresado, setPinIngresado] = useState('')
  const [errorPin, setErrorPin] = useState('')
  const [sesionActiva, setSesionActiva] = useState(null)
  const [pendientesCount, setPendientesCount] = useState(0)
  const [realtimeRevision, setRealtimeRevision] = useState(0)
  const [equiposRevision, setEquiposRevision] = useState(0)

  const actualizarContadorPendientes = async () => {
    const rep = (await dbLocal.cola_reportes.toArray()).filter((r) => !r.sincronizado).length
    const ord = (await dbLocal.cola_ordenes.toArray()).filter((o) => !o.sincronizado).length
    const cie = (await dbLocal.cola_cierres.toArray()).filter((c) => !c.sincronizado).length
    setPendientesCount(rep + ord + cie)
  }

  const ejecutarSincronizacion = async (mostrarAlerta = false) => {
    setSincronizando(true)
    await procesarColasPendientes(mostrarAlerta)
    await sincronizarCatalogosLocales()
    const lista = await dbLocal.usuarios.toArray()
    setUsuarios(lista)
    await actualizarContadorPendientes()
    setSincronizando(false)
  }

  useEffect(() => {
    ejecutarSincronizacion()

    const manejarOnline = () => {
      setEnLinea(true)
      ejecutarSincronizacion()
    }
    const manejarOffline = () => setEnLinea(false)

    window.addEventListener('online', manejarOnline)
    window.addEventListener('offline', manejarOffline)
    return () => {
      window.removeEventListener('online', manejarOnline)
      window.removeEventListener('offline', manejarOffline)
    }
  }, [])

  useEffect(() => {
    if (!enLinea || !supabase) return

    const canal = supabase
      .channel('cambios-planta-mrm')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'reportes_intervenciones' },
        () => setRealtimeRevision((revision) => revision + 1)
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'equipos' },
        () => {
          sincronizarCatalogosLocales()
            .then((resultado) => {
              if (!resultado.ok) {
                console.error('No se pudo actualizar el catálogo local de equipos:', resultado.motivo)
              }
              setRealtimeRevision((revision) => revision + 1)
              setEquiposRevision((revision) => revision + 1)
            })
            .catch((error) => {
              console.error('Error actualizando el catálogo tras un cambio en equipos:', error)
            })
        }
      )
      .subscribe((status, error) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          console.error('Error en el canal de cambios de planta:', error || status)
        }
      })

    return () => {
      void supabase.removeChannel(canal)
    }
  }, [enLinea])

  // Reintento automático cada 5 segundos mientras haya elementos en cola y conexión activa
  useEffect(() => {
    if (!enLinea || pendientesCount === 0) return

    const timer = setInterval(() => {
      ejecutarSincronizacion(false)
    }, 5000)

    return () => clearInterval(timer)
  }, [enLinea, pendientesCount])

  // Manejo del teclado numérico táctil de 4 dígitos
  const presionarDigito = (digito) => {
    if (pinIngresado.length >= 4) return
    const nuevoPin = pinIngresado + digito
    setPinIngresado(nuevoPin)
    setErrorPin('')

    if (nuevoPin.length === 4) {
      if (nuevoPin === String(usuarioSeleccionado.pin)) {
        setSesionActiva(usuarioSeleccionado)
        setPinIngresado('')
      } else {
        setErrorPin('PIN incorrecto. Intenta nuevamente.')
        setTimeout(() => setPinIngresado(''), 600)
      }
    }
  }

  return (
    <div className="min-h-screen bg-[#0B1120] text-slate-100 flex flex-col">
      {/* BARRA SUPERIOR DE ESTADO EN VIVO */}
      <header className="bg-[#1E293B] border-b border-slate-700 px-4 py-3 flex items-center justify-between sticky top-0 z-20">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-cyan-500/20 border border-cyan-400 flex items-center justify-center font-bold text-cyan-400 text-xs">
            360°
          </div>
          <div>
            <h1 className="font-bold text-sm tracking-wide text-white">TPM 360° · MRM</h1>
            <p className="text-[11px] text-slate-400">Maestranza La Serena</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {pendientesCount > 0 && (
            <button
              onClick={() => ejecutarSincronizacion(true)}
              className="text-xs bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 px-2.5 py-1 rounded-full font-mono cursor-pointer"
              title="Tocar para sincronizar ahora"
            >
              {pendientesCount} en cola
            </button>
          )}

          <button
            onClick={ejecutarSincronizacion}
            disabled={!enLinea || sincronizando}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border ${
              enLinea
                ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40'
                : 'bg-rose-500/15 text-rose-400 border-rose-500/40'
            }`}
          >
            {sincronizando ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : enLinea ? (
              <Wifi className="w-3.5 h-3.5" />
            ) : (
              <WifiOff className="w-3.5 h-3.5" />
            )}
            {sincronizando ? 'Sincronizando...' : enLinea ? 'En Línea' : 'Modo Offline'}
          </button>

          {sesionActiva && (
            <button
              onClick={() => {
                setSesionActiva(null)
                setUsuarioSeleccionado(null)
              }}
              className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
              title="Cerrar turno"
            >
              <LogOut className="w-4 h-4" />
            </button>
          )}
        </div>
      </header>

      {/* CONTENIDO PRINCIPAL */}
      <main className="flex-1 p-4 max-w-4xl w-full mx-auto flex flex-col justify-center">
        {!sesionActiva ? (
          /* PANTALLA 1: SELECCIÓN NOMINAL + PIN DE 4 DÍGITOS */
          <div className="space-y-6">
            <div className="text-center">
              <h2 className="text-xl font-bold text-white">Control de Acceso en Planta</h2>
              <p className="text-sm text-slate-400 mt-1">
                Selecciona tu perfil para iniciar turno (funciona con o sin internet)
              </p>
            </div>

            {!usuarioSeleccionado ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {usuarios.length === 0 ? (
                  <div className="col-span-2 text-center py-8 text-slate-400 text-sm bg-[#1E293B] rounded-xl border border-slate-700 p-4">
                    Cargando personal desde Supabase... Si no aparecen usuarios, verifica tu archivo <code className="text-cyan-400">.env</code> y que la tabla <code className="text-cyan-400">usuarios</code> tenga datos.
                  </div>
                ) : (
                  usuarios.map((u) => (
                    <button
                      key={u.codigo_interno}
                      onClick={() => setUsuarioSeleccionado(u)}
                      className="flex items-center gap-3 p-4 rounded-xl bg-[#1E293B] hover:bg-slate-800 border border-slate-700 hover:border-cyan-500 transition text-left"
                    >
                      <div
                        className={`p-3 rounded-lg ${
                          u.rol === 'supervisor'
                            ? 'bg-amber-500/20 text-amber-400'
                            : 'bg-cyan-500/20 text-cyan-400'
                        }`}
                      >
                        {u.rol === 'supervisor' ? (
                          <ShieldCheck className="w-6 h-6" />
                        ) : (
                          <Wrench className="w-6 h-6" />
                        )}
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-mono text-slate-400">{u.codigo_interno}</span>
                          <span
                            className={`text-[10px] uppercase px-2 py-0.5 rounded font-semibold ${
                              u.rol === 'supervisor'
                                ? 'bg-amber-500/20 text-amber-300'
                                : 'bg-cyan-500/20 text-cyan-300'
                            }`}
                          >
                            {u.rol}
                          </span>
                        </div>
                        <p className="font-semibold text-white text-base">{u.nombre_completo}</p>
                        <p className="text-xs text-slate-400">{u.especialidad}</p>
                      </div>
                    </button>
                  ))
                )}
              </div>
            ) : (
              /* TECLADO NUMÉRICO DE 4 DÍGITOS */
              <div className="max-w-xs mx-auto bg-[#1E293B] border border-slate-700 rounded-2xl p-6 space-y-5">
                <div className="text-center">
                  <div className="w-12 h-12 rounded-full bg-cyan-500/20 text-cyan-400 flex items-center justify-center mx-auto mb-2">
                    <Lock className="w-6 h-6" />
                  </div>
                  <p className="font-bold text-white">{usuarioSeleccionado.nombre_completo}</p>
                  <p className="text-xs text-slate-400">Ingresa tu PIN de 4 dígitos</p>
                </div>

                {/* Indicador de 4 puntos */}
                <div className="flex justify-center gap-3">
                  {[0, 1, 2, 3].map((i) => (
                    <div
                      key={i}
                      className={`w-4 h-4 rounded-full border-2 ${
                        pinIngresado.length > i
                          ? 'bg-cyan-400 border-cyan-400'
                          : 'border-slate-500'
                      }`}
                    />
                  ))}
                </div>

                {errorPin && <p className="text-xs text-center text-rose-400">{errorPin}</p>}

                {/* Botones táctiles grandes para uso en taller */}
                <div className="grid grid-cols-3 gap-2.5">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Volver', '0', 'Borrar'].map(
                    (tecla) => (
                      <button
                        key={tecla}
                        onClick={() => {
                          if (tecla === 'Volver') {
                            setUsuarioSeleccionado(null)
                            setPinIngresado('')
                            setErrorPin('')
                          } else if (tecla === 'Borrar') {
                            setPinIngresado((prev) => prev.slice(0, -1))
                          } else {
                            presionarDigito(tecla)
                          }
                        }}
                        className={`py-3.5 rounded-xl font-bold text-lg transition ${
                          tecla === 'Volver' || tecla === 'Borrar'
                            ? 'bg-slate-800 text-slate-300 text-xs'
                            : 'bg-slate-700/70 hover:bg-cyan-500/30 text-white'
                        }`}
                      >
                        {tecla}
                      </button>
                    )
                  )}
                </div>
              </div>
            )}
          </div>
        ) : sesionActiva.rol === 'mecanico' ? (
          <VistaMecanico
            usuario={sesionActiva}
            enLinea={enLinea}
            onSyncRequest={ejecutarSincronizacion}
            equiposRevision={equiposRevision}
          />
        ) : (
          <VistaSupervisor
            usuario={sesionActiva}
            enLinea={enLinea}
            onSyncRequest={ejecutarSincronizacion}
            realtimeRevision={realtimeRevision}
          />
        )}
      </main>
    </div>
  )
}
