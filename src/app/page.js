"use client";

import { useState, useEffect } from 'react';
import { createClient } from '@supabase/supabase-js';
import { format, addDays, addMonths, isWeekend, startOfWeek, startOfMonth, parseISO, differenceInDays } from 'date-fns';

// --- INITIALIZE SUPABASE ---
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const supabase = createClient(supabaseUrl, supabaseKey);

const COL_WIDTH = 60; // Fixed width for perfect drag math

export default function ResourceDashboard() {
    const [team, setTeam] = useState([]);
    const [tasks, setTasks] = useState([]); // Formerly allocations
    const [loading, setLoading] = useState(true);
    
    // --- VIEW STATES ---
    const [viewMode, setViewMode] = useState('day-to-day'); 
    const [baseDate, setBaseDate] = useState(startOfWeek(new Date(), { weekStartsOn: 1 })); 
    
    // --- FILTER STATES ---
    const [activePod, setActivePod] = useState('All');
    const [selectedPeopleIds, setSelectedPeopleIds] = useState([]); 
    const [showTeamFilter, setShowTeamFilter] = useState(false);
    
    // --- MODAL STATES ---
    const [selectedTask, setSelectedTask] = useState(null);

    // --- FETCH DATA ---
    useEffect(() => { fetchData(); }, []);

    const fetchData = async () => {
        const { data: teamData } = await supabase.from('team').select('*').order('id');
        const { data: taskData } = await supabase.from('allocations').select('*');
        if (teamData) setTeam(teamData);
        if (taskData) setTasks(taskData);
        setLoading(false);
    };

    // --- TIME GENERATORS (No Weekends) ---
    const generateTimeColumns = () => {
        let cols = [];
        if (viewMode === 'day-to-day') {
            let current = baseDate;
            while (cols.length < 20) { // 4 weeks of strict workdays
                if (!isWeekend(current)) cols.push(current);
                current = addDays(current, 1);
            }
        } else {
            for (let i = 0; i < 12; i++) cols.push(addMonths(startOfMonth(baseDate), i));
        }
        return cols;
    };
    
    const timeColumns = generateTimeColumns();

    // --- POSITIONING MATH ---
    const getTaskStyle = (taskStart, taskEnd) => {
        const startStr = taskStart.split('T')[0];
        const endStr = taskEnd.split('T')[0];
        
        let startIdx = timeColumns.findIndex(col => format(col, 'yyyy-MM-dd') >= startStr);
        let endIdx = timeColumns.findIndex(col => format(col, 'yyyy-MM-dd') >= endStr);
        
        // Edge cases for out of bounds
        if (startIdx === -1) startIdx = 0; 
        if (endIdx === -1) endIdx = timeColumns.length - 1;

        return { 
            left: `${startIdx * COL_WIDTH}px`,
            width: `${(endIdx - startIdx + 1) * COL_WIDTH}px`,
            display: startStr > format(timeColumns[timeColumns.length - 1], 'yyyy-MM-dd') || endStr < format(timeColumns[0], 'yyyy-MM-dd') ? 'none' : 'flex'
        };
    };

    // --- DRAG & DROP LOGIC ---
    const handleDragStart = (e, task, actionType) => {
        e.dataTransfer.setData('payload', JSON.stringify({ id: task.id, action: actionType, currentStart: task.start_date, currentEnd: task.end_date }));
    };

    const handleDrop = async (e, targetPersonId, colIndex) => {
        e.preventDefault();
        const payload = JSON.parse(e.dataTransfer.getData('payload'));
        const droppedDateStr = format(timeColumns[colIndex], 'yyyy-MM-dd');
        
        let newStart = payload.currentStart;
        let newEnd = payload.currentEnd;

        if (payload.action === 'move') {
            const duration = differenceInDays(parseISO(payload.currentEnd), parseISO(payload.currentStart));
            newStart = droppedDateStr;
            newEnd = format(addDays(parseISO(droppedDateStr), duration), 'yyyy-MM-dd');
        } else if (payload.action === 'extend') {
            if (droppedDateStr < newStart) return; // Prevent negative width
            newEnd = droppedDateStr;
        }

        // Optimistic UI Update
        setTasks(prev => prev.map(t => t.id === payload.id ? { ...t, personId: targetPersonId, start_date: newStart, end_date: newEnd } : t));

        // Background Database Update
        await supabase.from('allocations').update({ personId: targetPersonId, start_date: newStart, end_date: newEnd }).eq('id', payload.id);
    };

    // --- CRUD ACTIONS ---
    const handleAddTask = async () => {
        const taskName = prompt("Enter new task name:");
        if (!taskName) return;
        
        const firstPersonId = team.length > 0 ? team[0].id : null;
        if (!firstPersonId) return alert("Please add a team member first!");

        const todayStr = format(new Date(), 'yyyy-MM-dd');
        const newTask = {
            personId: firstPersonId,
            project: taskName, // Stored in the original 'project' column for stability
            start_date: todayStr,
            end_date: todayStr,
            pct: 100,
            status: 'Confirmed',
            parent_project: 'Unassigned',
            tier: 'Tier 2'
        };

        const { data } = await supabase.from('allocations').insert([newTask]).select();
        if (data) setTasks([...tasks, data[0]]);
    };

    const saveTaskDetails = async (e) => {
        e.preventDefault();
        // Optimistic update
        setTasks(prev => prev.map(t => t.id === selectedTask.id ? selectedTask : t));
        
        // Save to DB
        await supabase.from('allocations').update({
            project: selectedTask.project,
            desc: selectedTask.desc,
            parent_project: selectedTask.parent_project,
            deadline: selectedTask.deadline,
            tier: selectedTask.tier
        }).eq('id', selectedTask.id);
        
        setSelectedTask(null);
    };

    // --- FILTER LOGIC ---
    let filteredTeam = team.filter(p => activePod === 'All' || p.pod === activePod);
    if (selectedPeopleIds.length > 0) filteredTeam = filteredTeam.filter(p => selectedPeopleIds.includes(p.id));

    if (loading) return <div className="p-10 text-center font-medium text-gray-500">Loading Studio Data...</div>;

    return (
        <main className="min-h-screen bg-gray-50 text-gray-900 font-sans p-8 overflow-hidden">
            <div className="max-w-[1400px] mx-auto">
                {/* Header */}
                <div className="flex justify-between items-end mb-8">
                    <div>
                        <h1 className="text-3xl font-semibold tracking-tight">Studio Resources</h1>
                        <p className="text-sm text-gray-500 mt-1">Real-time scheduling and capacity</p>
                    </div>
                    
                    <div className="flex gap-4 items-center">
                        <button onClick={handleAddTask} className="bg-black text-white px-4 py-2 text-sm font-medium rounded-md hover:bg-gray-800 shadow-sm">
                            + Add Task
                        </button>
                        <select 
                            className="border border-gray-300 rounded-md text-sm px-3 py-2 bg-white shadow-sm font-medium"
                            value={viewMode}
                            onChange={(e) => setViewMode(e.target.value)}
                        >
                            <option value="day-to-day">Day-to-Day (4 Weeks)</option>
                            <option value="pipeline">Pipeline (12 Months)</option>
                        </select>
                    </div>
                </div>

                {/* Filters Row */}
                <div className="flex justify-between items-center mb-6">
                    <div className="flex bg-gray-200/50 p-1 rounded-lg">
                        {['All', 'Brand Identity', 'Campaign Creative', 'Growth'].map(pod => (
                            <button key={pod} onClick={() => setActivePod(pod)} className={`px-4 py-1.5 text-sm font-medium rounded-md transition-all ${activePod === pod ? 'bg-white shadow-sm text-black' : 'text-gray-500 hover:text-black'}`}>
                                {pod}
                            </button>
                        ))}
                    </div>

                    <div className="relative">
                        <button onClick={() => setShowTeamFilter(!showTeamFilter)} className="text-sm font-medium text-gray-600 bg-white border border-gray-300 px-3 py-1.5 rounded-md flex items-center gap-2 shadow-sm">
                            Filter by Person {selectedPeopleIds.length > 0 && `(${selectedPeopleIds.length})`}
                        </button>
                        {showTeamFilter && (
                            <div className="absolute right-0 mt-2 w-48 bg-white border border-gray-200 rounded-lg shadow-xl z-50 p-2">
                                <div className="max-h-64 overflow-y-auto space-y-1">
                                    {team.map(person => (
                                        <label key={person.id} className="flex items-center gap-2 text-sm p-1.5 hover:bg-gray-50 rounded cursor-pointer">
                                            <input type="checkbox" checked={selectedPeopleIds.includes(person.id)} onChange={() => {
                                                setSelectedPeopleIds(prev => prev.includes(person.id) ? prev.filter(pid => pid !== person.id) : [...prev, person.id]);
                                            }} className="rounded" />
                                            {person.name}
                                        </label>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>
                </div>

                {/* The Timeline Board */}
                <div className="bg-white border border-gray-200 rounded-xl overflow-x-auto shadow-sm pb-10">
                    {/* Header Row */}
                    <div className="flex border-b border-gray-200 bg-gray-50 min-w-max">
                        <div className="w-64 flex-shrink-0 p-4 font-bold text-xs text-gray-500 uppercase border-r border-gray-200 sticky left-0 bg-gray-50 z-20 shadow-[2px_0_5px_rgba(0,0,0,0.02)]">
                            Team Member
                        </div>
                        <div className="flex relative" style={{ width: `${timeColumns.length * COL_WIDTH}px` }}>
                            {timeColumns.map((date, idx) => (
                                <div key={idx} style={{ width: COL_WIDTH }} className="p-2 flex flex-col items-center justify-center border-r border-gray-200">
                                    {viewMode === 'day-to-day' ? (
                                        <>
                                            <span className="text-[10px] text-gray-400 font-bold uppercase">{format(date, 'EEE')}</span>
                                            <span className="text-sm font-medium">{format(date, 'd')}</span>
                                        </>
                                    ) : (
                                        <span className="text-sm font-medium">{format(date, 'MMM')}</span>
                                    )}
                                </div>
                            ))}
                        </div>
                    </div>

                    {/* Team Rows */}
                    <div className="divide-y divide-gray-100 min-w-max">
                        {filteredTeam.map((person) => (
                            <div key={person.id} className="flex relative hover:bg-gray-50/50">
                                {/* Left Sticky Column */}
                                <div className="w-64 flex-shrink-0 p-4 border-r border-gray-200 sticky left-0 bg-white z-10 shadow-[2px_0_5px_rgba(0,0,0,0.02)]">
                                    <span className="font-medium text-sm text-gray-900 block">{person.name}</span>
                                    <span className="text-xs text-gray-500">{person.discipline}</span>
                                </div>

                                {/* The Grid Canvas */}
                                <div className="flex relative min-h-[64px]" style={{ width: `${timeColumns.length * COL_WIDTH}px` }}>
                                    
                                    {/* Background Drop Zones */}
                                    {timeColumns.map((_, idx) => (
                                        <div 
                                            key={`bg-${idx}`} 
                                            style={{ width: COL_WIDTH }}
                                            className="border-r border-gray-100 h-full"
                                            onDragOver={(e) => e.preventDefault()}
                                            onDrop={(e) => handleDrop(e, person.id, idx)}
                                        />
                                    ))}

                                    {/* Floating Tasks */}
                                    {tasks.filter(t => t.personId === person.id).map(task => {
                                        const style = getTaskStyle(task.start_date, task.end_date);
                                        return (
                                            <div 
                                                key={task.id}
                                                draggable
                                                onDragStart={(e) => handleDragStart(e, task, 'move')}
                                                style={{ ...style, position: 'absolute', top: '8px', bottom: '8px' }}
                                                className="mx-1 rounded-md shadow-sm border border-gray-900 bg-gray-900 text-white group cursor-move z-10 transition-all hover:z-20"
                                            >
                                                <div 
                                                    className="px-2 py-1 text-xs font-medium truncate flex-1 h-full flex flex-col justify-center"
                                                    onClick={() => setSelectedTask(task)} // Click to open modal
                                                >
                                                    {task.project}
                                                </div>
                                                
                                                {/* Drag-to-Extend Handle */}
                                                <div 
                                                    draggable
                                                    onDragStart={(e) => { e.stopPropagation(); handleDragStart(e, task, 'extend'); }}
                                                    className="absolute right-0 top-0 bottom-0 w-4 bg-white/10 hover:bg-white/40 cursor-e-resize rounded-r-md flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity border-l border-black/20"
                                                >
                                                    <div className="w-0.5 h-3 bg-white/70 rounded-full pointer-events-none" />
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>

                {/* TASK DETAILS MODAL */}
                {selectedTask && (
                    <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
                        <form onSubmit={saveTaskDetails} className="bg-white rounded-xl shadow-2xl p-6 max-w-md w-full relative">
                            <button type="button" onClick={() => setSelectedTask(null)} className="absolute top-4 right-4 text-gray-400 hover:text-black">✕</button>
                            <h2 className="text-xl font-bold mb-6">Task Details</h2>
                            
                            <div className="space-y-4">
                                <div>
                                    <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Task Name</label>
                                    <input required type="text" value={selectedTask.project} onChange={(e) => setSelectedTask({...selectedTask, project: e.target.value})} className="w-full border rounded-md p-2 text-sm focus:ring-1 focus:ring-black outline-none" />
                                </div>
                                
                                <div>
                                    <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Parent Project</label>
                                    <input type="text" value={selectedTask.parent_project || ''} onChange={(e) => setSelectedTask({...selectedTask, parent_project: e.target.value})} placeholder="e.g. Q2 Brand Campaign" className="w-full border rounded-md p-2 text-sm focus:ring-1 focus:ring-black outline-none" />
                                </div>

                                <div className="grid grid-cols-2 gap-4">
                                    <div>
                                        <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Priority Tier</label>
                                        <select value={selectedTask.tier || 'Tier 2'} onChange={(e) => setSelectedTask({...selectedTask, tier: e.target.value})} className="w-full border rounded-md p-2 text-sm focus:ring-1 focus:ring-black outline-none bg-white">
                                            <option value="Tier 1">Tier 1 (Critical)</option>
                                            <option value="Tier 2">Tier 2</option>
                                            <option value="Tier 3">Tier 3</option>
                                            <option value="Spark">Spark (Ad Hoc)</option>
                                        </select>
                                    </div>
                                    <div>
                                        <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Hard Deadline</label>
                                        <input type="date" value={selectedTask.deadline || ''} onChange={(e) => setSelectedTask({...selectedTask, deadline: e.target.value})} className="w-full border rounded-md p-2 text-sm focus:ring-1 focus:ring-black outline-none" />
                                    </div>
                                </div>

                                <div>
                                    <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Description & Notes</label>
                                    <textarea rows="3" value={selectedTask.desc || ''} onChange={(e) => setSelectedTask({...selectedTask, desc: e.target.value})} placeholder="Add context, links, or handoff notes..." className="w-full border rounded-md p-2 text-sm focus:ring-1 focus:ring-black outline-none resize-none" />
                                </div>
                            </div>

                            <div className="mt-8 flex gap-3">
                                <button type="submit" className="flex-1 bg-black text-white py-2.5 rounded-md text-sm font-medium hover:bg-gray-800 transition">Save Changes</button>
                            </div>
                        </form>
                    </div>
                )}
            </div>
        </main>
    );
}