import Combobox from "./Combobox";
import { DateInput } from "./DateRangeCalendar";

const pad = (value: number) => String(value).padStart(2, "0");
const HOURS = Array.from({ length: 24 }, (_, index) => pad(index));
const MINUTES = Array.from({ length: 60 }, (_, index) => pad(index));

export interface DateTimeInputProps {
	value: string;
	onChange: (value: string) => void;
	disabled?: boolean;
}

export default function DateTimeInput({
	value,
	onChange,
	disabled = false,
}: DateTimeInputProps) {
	const [datePart = "", timePart = ""] = String(value || "").split("T");
	const [hour = "00", minute = "00"] = timePart.split(":");
	const emit = (date: string, nextHour: string, nextMinute: string) => {
		onChange(`${date}T${nextHour}:${nextMinute}`);
	};

	return (
		<div className="grid grid-cols-[minmax(0,1fr)_70px_70px] gap-2">
			<DateInput
				value={datePart}
				onChange={date => emit(date, hour, minute)}
				disabled={disabled}
				placeholder="Chọn ngày"
			/>
			<Combobox
				value={hour}
				onChange={event => emit(datePart, event.target.value, minute)}
				disabled={disabled}
				aria-label="Giờ"
			>
				{HOURS.map(item => (
					<option key={item} value={item}>
						{item}
					</option>
				))}
			</Combobox>
			<Combobox
				value={minute}
				onChange={event => emit(datePart, hour, event.target.value)}
				disabled={disabled}
				aria-label="Phút"
			>
				{MINUTES.map(item => (
					<option key={item} value={item}>
						{item}
					</option>
				))}
			</Combobox>
		</div>
	);
}
